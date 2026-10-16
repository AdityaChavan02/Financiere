/**
 * Receipts, payment screenshots and invoices: who was paid, on what date, how much, what for, and whether the
 * lines add up to the total.
 */
import type { OcrDocument, OcrLine } from "./ocr.js";
import { findDates, findMoney, hasPriceShape, parseMoneyToken, squash } from "./parse.js";
import type { Field, ReceiptData, ReceiptItem, Tally, UnderstandOptions } from "./types.js";
import { UNCHECKED } from "./types.js";

const NOISE_TOP =
  /^(tax invoice|invoice|receipt|cash ?memo|cash bill|bill|gstin|gst|ph|phone|tel|mob|mobile|email|e-?mail|www|http|date|time|bill no|order|table|welcome|thank|original|duplicate|copy|customer|cin|fssai|pan|dl no|d\.?l\.? no|address|name|cashier|pos|counter|page)\b/;

const NOT_ITEM =
  /(?:\b(?:sub ?total|total|tax|cgst|sgst|igst|gst|vat|cess|round|discount|saving|savings|offer|coupon|change|cash|tendered|paid|balance|due|upi|card|visa|master|rupay|thank|gstin|phone|ph|tel|date|time|bill no|invoice|order|table|cashier|token|pos|amount|qty|quantity|mrp|rate|hsn|description|particulars|item name|s\.?no|sr\.?\s?no|service charge|packing|delivery|tip|points|reward|visit|www|http|volume|ltr|litre|litres|product|reading|odometer)\b|@)/;

const TOTAL_STRONG =
  /\b((grand|net|bill|invoice|final) ?(total|amount|amt)|total (payable|amount payable|amt payable|due|amount due|invoice value)|amount (payable|due|paid)|amt\.? payable|to pay|you pay|balance due|total value)\b/;
const TOTAL_WEAK = /\btotal\b/;
const TOTAL_EXCLUDE =
  /(sub ?total|total (qty|quantity|items|item|savings|saving|tax|gst|cgst|sgst|igst|discount|points|taxable|before)|taxable|items?\s*:?\s*\d+\s*$)/;

interface Cand {
  line: number;
  amount: bigint;
  strength: number;
}

function lineAmount(lines: OcrLine[], i: number, exponent: number): bigint | null {
  const line = lines[i];
  if (!line) return null;
  const m = findMoney(line.text, exponent).filter((x) => !(x.raw.length <= 2 && !hasPriceShape(line.text)));
  if (m.length > 0) return (m[m.length - 1] as { minor: bigint }).minor;
  // the label and the figure are sometimes read as two rows
  const next = lines[i + 1];
  if (next && next.cells.length <= 2) {
    const n = findMoney(next.text, exponent);
    if (n.length === 1 && n[0] && next.text.replace(/[^A-Za-z]/g, "").length <= 3) return n[0].minor;
  }
  return null;
}

function field<T>(value: T, confidence: number, line: number | null): Field<T> {
  return { value, confidence, line };
}

function abs(n: bigint): bigint {
  return n < 0n ? -n : n;
}

/** The first plausible shop name near the top of the page. */
function findMerchant(lines: OcrLine[]): Field<string> | null {
  // a payment screenshot names its payee: "Paid to Swiggy"
  for (let i = 0; i < Math.min(lines.length, 14); i++) {
    const t = lines[i]?.text ?? "";
    const m =
      /\b(?:paid to|payment to|sent to|to|received from|from)\s*[:-]?\s+([A-Za-z][A-Za-z0-9&.' ]{2,40})$/i.exec(
        t.trim(),
      );
    if (m && /\b(paid|payment|sent|received)\b/i.test(t + " " + (lines[i - 1]?.text ?? ""))) {
      return field(clean(m[1] ?? ""), 0.85, i);
    }
    if (/^(paid to|payment to|sent to)$/i.test(t.trim()) && lines[i + 1])
      return field(clean(lines[i + 1]?.text ?? ""), 0.85, i + 1);
  }
  for (let i = 0; i < Math.min(lines.length, 9); i++) {
    const t = (lines[i]?.text ?? "").trim();
    const s = squash(t);
    const letters = (t.match(/[A-Za-z]/g) ?? []).length;
    const digits = (t.match(/\d/g) ?? []).length;
    if (letters < 3 || digits > letters) continue;
    if (NOISE_TOP.test(s)) {
      // "WELCOME TO" is followed by the name
      if (/^welcome( to)?$/.test(s) && lines[i + 1])
        return field(clean(lines[i + 1]?.text ?? ""), 0.7, i + 1);
      continue;
    }
    if (findDates(t, "2026-01-01").length > 0) continue;
    return field(clean(t), i < 3 ? 0.8 : 0.6, i);
  }
  return null;
}

function clean(s: string): string {
  return s
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.)]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function extractReceipt(doc: OcrDocument, o: UnderstandOptions): ReceiptData {
  const ex = o.exponent ?? 2;
  const lines = doc.lines;
  const text = lines.map((l) => l.text).join("\n");

  // ---- date
  let date: Field<string> | null = null;
  for (let i = 0; i < lines.length && !date; i++) {
    const t = lines[i]?.text ?? "";
    if (/\b(date|dt|dated|billed|txn|bill date|invoice date)\b/i.test(t)) {
      const d = findDates(t, o.today)[0];
      if (d) date = field(d.iso, 0.9, i);
    }
  }
  if (!date) {
    for (let i = 0; i < lines.length && !date; i++) {
      const d = findDates(lines[i]?.text ?? "", o.today)[0];
      if (d) date = field(d.iso, 0.7, i);
    }
  }

  // ---- the totals block: find the lines by their labels
  const totalCands: Cand[] = [];
  let subtotal: Field<bigint> | null = null;
  let discount: Field<bigint> | null = null;
  let roundOff = 0n;
  const taxByLabel = new Map<string, { amount: bigint; line: number }>();
  let taxTotal: { amount: bigint; line: number } | null = null;
  let firstTotalLine = lines.length;

  lines.forEach((l, i) => {
    const s = squash(l.text);
    if (/\b(gstin|gst (no|reg)|fssai|cin|pan)\b/.test(s)) return;
    if (/\b(cash|tendered|change|received|tip)\b/.test(s) && !TOTAL_STRONG.test(s)) return;
    const amt = lineAmount(lines, i, ex);
    if (amt === null) return;
    if (/sub ?total|items total|total before tax|taxable (value|amount|amt)|net amount before/.test(s)) {
      if (!subtotal) subtotal = field(abs(amt), 0.8, i);
      firstTotalLine = Math.min(firstTotalLine, i);
      return;
    }
    if (/round(ing)? ?off|rounded/.test(s)) {
      roundOff += /-|\(/.test(l.text) ? -abs(amt) : amt;
      return;
    }
    if (/discount|you saved|total savings|coupon|offer applied|promo/.test(s) && !TOTAL_STRONG.test(s)) {
      const v = abs(amt);
      if (!discount || v > discount.value) discount = field(v, 0.7, i);
      return;
    }
    if (/(total (tax|gst)|gst total|tax total|total taxes)/.test(s)) {
      taxTotal = { amount: abs(amt), line: i };
      return;
    }
    const taxLabel = /\b(cgst|sgst|igst|utgst|vat|cess|service (charge|tax)|gst(?!in))\b/.exec(s);
    if (taxLabel) {
      const key = taxLabel[1] as string;
      const prev = taxByLabel.get(key);
      // a summary table repeats a label: keep the larger figure, never add the same label twice
      if (!prev || abs(amt) > prev.amount) taxByLabel.set(key, { amount: abs(amt), line: i });
      firstTotalLine = Math.min(firstTotalLine, i);
      return;
    }
    if (TOTAL_EXCLUDE.test(s)) return;
    if (TOTAL_STRONG.test(s)) totalCands.push({ line: i, amount: abs(amt), strength: 3 });
    else if (TOTAL_WEAK.test(s)) totalCands.push({ line: i, amount: abs(amt), strength: 2 });
  });

  // ---- items: priced rows above the totals block
  const items: ReceiptItem[] = [];
  const headerAt = lines.findIndex(
    (l) =>
      /\b(item|description|particulars)\b/i.test(l.text) && /\b(qty|rate|amount|amt|price)\b/i.test(l.text),
  );
  const startAt = headerAt >= 0 ? headerAt + 1 : 0;
  const firstTotal =
    totalCands.length > 0 ? Math.min(...totalCands.map((c) => c.line), firstTotalLine) : firstTotalLine;
  for (let i = startAt; i < Math.min(lines.length, firstTotal); i++) {
    const l = lines[i] as OcrLine;
    const s = squash(l.text);
    if (NOT_ITEM.test(s)) continue;
    // the trailing run of numbers is the price block (qty, rate, amount); what is left of it is the name
    const toks = l.text.trim().split(/\s+/);
    const numeric = (t: string) => /^[₹]?(rs\.?)?[\dOolI|][\dOolI|,./-]*$/i.test(t) && /\d/.test(t);
    let end = toks.length;
    while (end > 0 && numeric(toks[end - 1] as string)) end--;
    const tail = toks.slice(end);
    if (tail.length === 0 || end === 0) continue;
    const priced = tail
      .map((t) => ({ raw: t, minor: parseMoneyToken(t, ex) }))
      .filter((x): x is { raw: string; minor: bigint } => x.minor !== null);
    if (priced.length === 0) continue;
    const decimals = priced.filter((x) => /[.,]\d{1,2}$/.test(x.raw));
    // a priced row shows a decimal amount; a bare integer needs a rate beside it to be taken as one
    if (decimals.length === 0 && priced.length < 2) continue;
    const amountTok =
      decimals[decimals.length - 1] ?? (priced[priced.length - 1] as { raw: string; minor: bigint });
    const rateTok =
      decimals.length >= 2 ? (decimals[decimals.length - 2] as { raw: string; minor: bigint }) : null;
    let nameToks = toks.slice(0, end);
    // a serial number in front ("1 TOOR DAL")
    if (
      nameToks.length > 1 &&
      /^\d{1,3}[.)]?$/.test(nameToks[0] as string) &&
      /[A-Za-z]/.test(nameToks[1] as string)
    )
      nameToks = nameToks.slice(1);
    let name = clean(nameToks.join(" "));
    let qty: number | null = null;
    // the integer just before the rate is the quantity when quantity x rate is the amount
    const ints = priced.filter((x) => !decimals.includes(x));
    const qtyTok = ints[ints.length - 1];
    if (qtyTok && /^\d{1,3}$/.test(qtyTok.raw)) {
      const q = Number(qtyTok.raw);
      if (q > 0) {
        if (rateTok && rateTok.minor * BigInt(q) === amountTok.minor) qty = q;
        else if (!rateTok && amountTok.minor % BigInt(q) === 0n && decimals.length === 1) qty = q;
      }
    }
    const lead = /^(\d{1,3})\s*[x×*]\s+(.+)$/i.exec(name);
    if (lead) {
      qty = qty ?? Number(lead[1]);
      name = clean(lead[2] ?? "");
    }
    if (name.replace(/[^A-Za-z]/g, "").length < 2) {
      // name wrapped onto the previous row
      const prev = lines[i - 1];
      if (prev && !hasPriceShape(prev.text) && !NOT_ITEM.test(squash(prev.text))) name = clean(prev.text);
      else continue;
    }
    items.push({ name, qty, amountMinor: abs(amountTok.minor), line: i });
  }

  // ---- tax
  let tax: Field<bigint> | null = null;
  if (taxTotal)
    tax = field((taxTotal as { amount: bigint }).amount, 0.8, (taxTotal as { line: number }).line);
  else if (taxByLabel.size > 0) {
    let sum = 0n;
    let line = 0;
    for (const v of taxByLabel.values()) {
      sum += v.amount;
      line = v.line;
    }
    tax = field(sum, 0.7, line);
  }

  // ---- choose the total that the rest of the page agrees with
  const itemsSum = items.reduce((s, it) => s + it.amountMinor, 0n);
  const tol = BigInt(Math.max(100, 10 ** ex)); // within a rupee: rounding
  const near = (a: bigint, b: bigint) => abs(a - b) <= tol;
  const sub = subtotal as Field<bigint> | null;
  const taxV = (tax as Field<bigint> | null)?.value ?? 0n;
  const disc = (discount as Field<bigint> | null)?.value ?? 0n;
  const agrees = (c: bigint): boolean =>
    (items.length > 0 &&
      (near(itemsSum - disc + roundOff, c) || near(itemsSum + taxV - disc + roundOff, c))) ||
    (sub !== null && (near(sub.value + taxV - disc + roundOff, c) || near(sub.value - disc + roundOff, c)));

  let total: Field<bigint> | null = null;
  if (totalCands.length > 0) {
    const best = Math.max(...totalCands.map((c) => c.strength));
    const strongest = totalCands.filter((c) => c.strength === best);
    const tallying = totalCands.filter((c) => agrees(c.amount));
    const pick =
      tallying.sort((a, b) => b.strength - a.strength || b.line - a.line)[0] ??
      strongest.sort((a, b) => b.line - a.line)[0];
    if (pick) total = field(pick.amount, tallying.length > 0 ? 0.95 : best === 3 ? 0.8 : 0.6, pick.line);
  }
  // no labelled total: a lone large amount (a payment screenshot) or the lines themselves
  if (!total) {
    const marked: { v: bigint; line: number }[] = [];
    lines.forEach((l, i) => {
      for (const m of findMoney(l.text, ex))
        if (m.marked && m.minor > 0n) marked.push({ v: m.minor, line: i });
    });
    const top = marked.sort((a, b) => Number(b.v - a.v))[0];
    if (top && lines.length <= 30) total = field(top.v, 0.6, top.line);
    else if (sub) total = field(sub.value + taxV - disc, 0.4, sub.line);
    else if (items.length > 0) total = field(itemsSum, 0.3, null);
  }

  // ---- does it add up?
  let tally: Tally = UNCHECKED;
  if (total && items.length > 0) {
    const t = (total as Field<bigint>).value;
    const inclusive = itemsSum - disc + roundOff;
    const exclusive = itemsSum + taxV - disc + roundOff;
    const useExclusive = !near(inclusive, t) && near(exclusive, t);
    const expected = useExclusive ? exclusive : inclusive;
    const diff = t - expected;
    tally = near(expected, t)
      ? {
          status: "ok",
          expectedMinor: expected,
          foundMinor: t,
          differenceMinor: 0n,
          message: useExclusive
            ? "The items plus tax add up to the total."
            : "The items add up to the total.",
        }
      : {
          status: "mismatch",
          expectedMinor: expected,
          foundMinor: t,
          differenceMinor: diff,
          message: "The items do not add up to the total. One line may have been misread: check the amounts.",
        };
  } else if (total && sub) {
    const expected = sub.value + taxV - disc + roundOff;
    const t = (total as Field<bigint>).value;
    tally = near(expected, t)
      ? {
          status: "ok",
          expectedMinor: expected,
          foundMinor: t,
          differenceMinor: 0n,
          message: "The subtotal and tax add up to the total.",
        }
      : {
          status: "mismatch",
          expectedMinor: expected,
          foundMinor: t,
          differenceMinor: t - expected,
          message: "The subtotal and tax do not add up to the total.",
        };
  }

  // ---- how it was paid
  let paymentMode: ReceiptData["paymentMode"] = null;
  let last4: Field<string> | null = null;
  let reference: Field<string> | null = null;
  let gstin: Field<string> | null = null;
  lines.forEach((l, i) => {
    const s = squash(l.text);
    if (!paymentMode) {
      if (/\b(upi|gpay|google pay|phonepe|paytm|bhim)\b/.test(s)) paymentMode = field("upi", 0.85, i);
      else if (
        /\b(visa|master ?card|rupay|debit card|credit card|card (payment|no|ending)|paid (by|via|using|with) card|pos)\b/.test(
          s,
        ) ||
        /\bcard\b.*(x{2,}|\*{2,}|•{2,})\s?\d{4}/.test(s)
      )
        paymentMode = field("card", 0.8, i);
      else if (
        /\b(paid (by|in) cash|cash (received|payment|paid)|mode:? cash|payment mode:? cash)\b/.test(s) ||
        /^cash$/.test(s)
      )
        paymentMode = field("cash", 0.8, i);
    }
    if (!last4) {
      const m =
        /(?:x{2,}|\*{2,}|•{2,}|ending(?: in| with)?|card no\.?|a\/c(?: no)?)\s*[-:]?\s*(\d{4})\b/i.exec(
          l.text,
        );
      if (m) last4 = field(m[1] as string, 0.85, i);
    }
    if (!reference) {
      const m =
        /\b(?:utr|ref(?:erence)?|txn|transaction)\s*(?:id|no|number|#)?\s*[:-]?\s*([A-Z0-9]{8,22})\b/i.exec(
          l.text,
        );
      if (m && /\d/.test(m[1] as string)) reference = field(m[1] as string, 0.8, i);
    }
    if (!gstin) {
      const m = /\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/.exec(l.text.toUpperCase());
      if (m) gstin = field(m[1] as string, 0.9, i);
    }
  });
  if (!paymentMode && /\bcash\b/i.test(text) && /\b(change|tendered)\b/i.test(text))
    paymentMode = field("cash", 0.6, null);

  return {
    merchant: findMerchant(lines),
    date,
    total,
    subtotal,
    tax,
    discount,
    items,
    paymentMode,
    last4,
    reference,
    gstin,
    tally,
  };
}
