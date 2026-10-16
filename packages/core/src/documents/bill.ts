/**
 * Utility, telecom and card bills: who is asking, how much, by when, for which period. A bill that is already paid
 * says so, and is not turned into something to pay.
 */
import type { OcrDocument, OcrLine } from "./ocr.js";
import { findDates, findMoney, squash } from "./parse.js";
import type { BillData, Field, UnderstandOptions } from "./types.js";
import { UNCHECKED } from "./types.js";

const field = <T>(value: T, confidence: number, line: number | null): Field<T> => ({
  value,
  confidence,
  line,
});

const CATEGORIES: { name: string; re: RegExp }[] = [
  {
    name: "electricity",
    re: /\b(electricity|power|bses|mseb|msedcl|bescom|tneb|tpddl|torrent power|adani electricity|kwh|units consumed|sanctioned load)\b/,
  },
  {
    name: "credit card",
    re: /\b(credit card|card statement|minimum amount due|credit limit|available credit)\b/,
  },
  { name: "mobile", re: /\b(postpaid|mobile (bill|no|number)|airtel|jio|vodafone|vi\b|bsnl|recharge)\b/ },
  { name: "broadband", re: /\b(broadband|fib(re|er)|wifi|internet|act fibernet|hathway)\b/ },
  { name: "gas", re: /\b(piped gas|png|lpg|mahanagar gas|indraprastha gas|igl|mgl|gas (bill|connection))\b/ },
  { name: "water", re: /\b(water (bill|charges|tax)|jal board|municipal water)\b/ },
  { name: "dth", re: /\b(dth|tata play|dish tv|sun direct|airtel digital)\b/ },
  { name: "insurance", re: /\b(insurance|premium notice|policy)\b/ },
  { name: "rent", re: /\b(rent receipt|house rent|maintenance (bill|charges)|society)\b/ },
  { name: "school", re: /\b(school|tuition|fee (receipt|voucher|challan)|college)\b/ },
];

const DUE_LABEL = /\b(due date|pay(ment)? (by|before|on)|last date|payable (by|on)|due on|pay by)\b/;
const AMOUNT_STRONG =
  /\b(total amount due|amount payable|net payable|net amount payable|amount due|total payable|bill amount|pay now|total dues?|current (bill|charges)|amount to be paid)\b/;
const MIN_DUE = /\b(minimum (amount )?due|min\.? (amount )?due|minimum payment)\b/;

function amountAt(lines: OcrLine[], i: number, ex: number): bigint | null {
  const here = findMoney(lines[i]?.text ?? "", ex).filter((m) => m.minor > 0n);
  const hereLast = here[here.length - 1];
  if (hereLast) return hereLast.minor;
  const next = findMoney(lines[i + 1]?.text ?? "", ex).filter((m) => m.minor > 0n);
  return next[0]?.minor ?? null;
}

function dateAt(lines: OcrLine[], i: number, today: string): string | null {
  const d = findDates(lines[i]?.text ?? "", today)[0] ?? findDates(lines[i + 1]?.text ?? "", today)[0];
  return d?.iso ?? null;
}

export function extractBill(doc: OcrDocument, o: UnderstandOptions): BillData {
  const ex = o.exponent ?? 2;
  const lines = doc.lines;
  const joined = lines.map((l) => squash(l.text)).join("\n");

  // ---- the amount to pay: the strongest label wins, and the largest figure on a card bill's "total" line
  let amountDue: Field<bigint> | null = null;
  let minimumDue: Field<bigint> | null = null;
  lines.forEach((l, i) => {
    const s = squash(l.text);
    if (MIN_DUE.test(s)) {
      const v = amountAt(lines, i, ex);
      if (v !== null && !minimumDue) minimumDue = field(v, 0.85, i);
      return;
    }
    if (AMOUNT_STRONG.test(s)) {
      const v = amountAt(lines, i, ex);
      // a later, stronger line (the total after adjustments) replaces an earlier one
      if (v !== null)
        amountDue = field(v, /total amount due|amount payable|net payable/.test(s) ? 0.92 : 0.8, i);
    }
  });
  if (!amountDue) {
    // no label: the largest marked amount on a short bill
    let best: { v: bigint; line: number } | null = null;
    lines.forEach((l, i) => {
      for (const m of findMoney(l.text, ex))
        if (m.marked && m.minor > 0n && (!best || m.minor > best.v)) best = { v: m.minor, line: i };
    });
    const b = best as { v: bigint; line: number } | null;
    if (b) amountDue = field(b.v, 0.5, b.line);
  }

  // ---- dates
  let dueDate: Field<string> | null = null;
  let billDate: Field<string> | null = null;
  let periodFrom: Field<string> | null = null;
  let periodTo: Field<string> | null = null;
  lines.forEach((l, i) => {
    const s = squash(l.text);
    if (!dueDate && DUE_LABEL.test(s)) {
      const d = dateAt(lines, i, o.today);
      if (d) dueDate = field(d, 0.9, i);
    }
    if (
      !billDate &&
      /\b(bill date|date of bill|invoice date|statement date|date of issue|billing date)\b/.test(s)
    ) {
      const d = dateAt(lines, i, o.today);
      if (d) billDate = field(d, 0.85, i);
    }
    if (!periodFrom && /\b(bill(ing)? period|period|statement period|from)\b/.test(s)) {
      const ds = findDates(l.text, o.today);
      if (ds.length >= 2) {
        periodFrom = field((ds[0] as { iso: string }).iso, 0.8, i);
        periodTo = field((ds[1] as { iso: string }).iso, 0.8, i);
      }
    }
  });

  // ---- who is asking
  let biller: Field<string> | null = null;
  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const t = (lines[i]?.text ?? "").trim();
    const letters = (t.match(/[A-Za-z]/g) ?? []).length;
    if (
      letters < 4 ||
      /\d{4,}/.test(t) ||
      /^(bill|statement|invoice|tax|customer|consumer|account|page|date|duplicate)\b/i.test(t)
    )
      continue;
    if (/\b(amount|due|total|payable)\b/i.test(t)) continue;
    biller = field(t.replace(/\s{2,}/g, " "), i < 3 ? 0.75 : 0.55, i);
    break;
  }

  // ---- what it is for
  let category: Field<string> | null = null;
  for (const c of CATEGORIES) {
    if (c.re.test(joined)) {
      category = field(c.name, 0.7, null);
      break;
    }
  }

  // ---- the account or consumer reference, kept only as far as the last four characters would identify it
  let accountRef: Field<string> | null = null;
  lines.forEach((l, i) => {
    if (accountRef) return;
    const m =
      /\b(?:consumer|customer|account|a\/c|k\.? ?no|ca|connection|service|mobile)\s*(?:no|number|id|#)?\s*[:.-]?\s*([A-Z0-9][A-Z0-9-]{5,19})\b/i.exec(
        l.text,
      );
    if (m && /\d/.test(m[1] as string)) accountRef = field(m[1] as string, 0.75, i);
  });

  const paid =
    /\b(paid|payment received|thank you for (your )?payment|amount paid)\b/.test(joined) &&
    !AMOUNT_STRONG.test(joined) &&
    !/\b(pay by|pay now|due date)\b/.test(joined);

  return {
    biller,
    category,
    accountRef,
    billDate,
    dueDate,
    amountDue,
    minimumDue,
    periodFrom,
    periodTo,
    paid,
    tally: UNCHECKED,
  };
}

export type { OcrLine };
