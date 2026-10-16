/**
 * What kind of document is this? Keyword groups with weights, plus the shape of the page. Every decision comes
 * with its reasons, so the person can see why, and the other likely kinds are kept for a one-tap correction.
 */

import type { OcrDocument } from "./ocr.js";
import { findDates, findMoney, hasPriceShape, squash } from "./parse.js";
import type { Classification, DocKind } from "./types.js";

interface Rule {
  kind: DocKind;
  label: string;
  weight: number;
  re: RegExp;
}

const r = (kind: DocKind, label: string, weight: number, re: RegExp): Rule => ({ kind, label, weight, re });

const RULES: Rule[] = [
  // identity first: these are never read for numbers
  r("identity", "Aadhaar or unique identification", 6, /\b(aadhaar|aadhar|uidai|unique identification)\b/),
  r("identity", "PAN card", 6, /\b(permanent account number|income tax department|govt\.? of india)\b/),
  r(
    "identity",
    "passport or licence",
    5,
    /\b(passport|republic of india|driving licen[cs]e|election commission|voter)\b/,
  ),

  r(
    "payslip",
    "pay slip wording",
    6,
    /\b(pay ?slip|salary slip|payslip|salary statement|salary for the month)\b/,
  ),
  r("payslip", "earnings and deductions", 4, /\b(earnings)\b.*|\b(deductions)\b/),
  r("payslip", "net pay", 3, /\b(net pay|net salary|take home|net amount payable)\b/),
  r("payslip", "provident fund or TDS", 2, /\b(provident fund|p\.?f\.?|tds|professional tax|esi)\b/),
  r("payslip", "basic and HRA", 2, /\b(basic|h\.?r\.?a\.?|house rent allowance|special allowance)\b/),
  r("payslip", "employee", 2, /\b(employee (id|no|code|name)|emp\.? ?(id|code)|designation)\b/),

  r("policy", "policy number", 6, /\b(policy (no|number|#)|policy holder|policyholder)\b/),
  r("policy", "sum assured or insured", 5, /\b(sum assured|sum insured|cover amount|coverage)\b/),
  r("policy", "premium", 3, /\b(premium)\b/),
  r("policy", "nominee", 3, /\b(nominee)\b/),
  r("policy", "insurer", 3, /\b(insurance|assurance|irdai|mediclaim)\b/),
  r(
    "policy",
    "policy schedule",
    3,
    /\b(policy schedule|certificate of insurance|date of commencement|maturity date|life assured)\b/,
  ),

  r(
    "lease",
    "rent agreement",
    7,
    /\b(rent agreement|leave (and|&) licen[cs]e|lease (deed|agreement)|tenancy agreement|rental agreement)\b/,
  ),
  r(
    "lease",
    "landlord and tenant",
    5,
    /\b(landlord|lessor|licensor)\b.*\b(tenant|lessee|licensee)\b|\b(tenant|lessee|licensee)\b.*\b(landlord|lessor|licensor)\b/,
  ),
  r("lease", "monthly rent", 4, /\b(monthly rent|rent of rs|rent of inr|rent per month)\b/),
  r("lease", "security deposit", 3, /\b(security deposit|refundable deposit|deposit of)\b/),
  r(
    "lease",
    "lock-in or stamp",
    2,
    /\b(lock[- ]?in|stamp (duty|paper)|hereinafter|witnesseth|demised premises)\b/,
  ),

  r(
    "statement",
    "statement of account",
    6,
    /\b(statement of account|account statement|bank statement|e-?statement)\b/,
  ),
  r("statement", "balance columns", 4, /\b(opening balance|closing balance|brought forward)\b/),
  r(
    "statement",
    "transaction columns",
    4,
    /\b(narration|withdrawal( amt)?|chq\.?\s*\/?\s*ref|value (dt|date)|particulars)\b/,
  ),

  r(
    "bill",
    "amount due",
    6,
    /\b(amount (due|payable)|total (amount )?due|net payable|pay by|payment due date|due date|minimum (amount )?due)\b/,
  ),
  r(
    "bill",
    "bill period or number",
    4,
    /\b(bill (date|period|no|number)|billing (period|cycle)|consumer (no|number)|account (no|number)|customer (id|no))\b/,
  ),
  r(
    "bill",
    "utility readings",
    3,
    /\b(units consumed|meter|previous reading|current reading|connection|kwh|sanctioned load)\b/,
  ),
  r(
    "bill",
    "card statement summary",
    4,
    /\b(credit limit|available credit|total amount due|minimum amount due|statement date)\b/,
  ),
  r(
    "bill",
    "telecom or utility name",
    3,
    /\b(electricity|broadband|postpaid|dth|piped gas|water (bill|charges)|bses|mseb|msedcl|bescom|airtel|jio)\b/,
  ),

  r("invoice", "tax invoice", 4, /\b(tax invoice|invoice (no|number|date|#)|proforma)\b/),
  r(
    "invoice",
    "bill to or ship to",
    4,
    /\b(bill(ed)? to|ship(ped)? to|buyer|purchase order|p\.?o\.? (no|number))\b/,
  ),
  r("invoice", "payment terms", 3, /\b(payment terms|net ?(15|30|45)|due on receipt|bank details|ifsc)\b/),

  r(
    "receipt",
    "receipt wording",
    5,
    /\b(receipt|cash memo|bill no|bill #|order (no|id|number)|table (no|#)|token no)\b/,
  ),
  r(
    "receipt",
    "totals",
    4,
    /\b(grand total|sub ?total|total (amt|amount|qty)?|net (amount|total)|amount paid|round(ing)? ?off)\b/,
  ),
  r("receipt", "tax lines", 2, /\b(cgst|sgst|igst|gst|vat|service charge)\b/),
  r(
    "receipt",
    "point of sale",
    3,
    /\b(thank you|visit again|cashier|pos|terminal|change due|tendered|paid by|payment mode|upi|card ending)\b/,
  ),
  r(
    "receipt",
    "payment confirmation",
    5,
    /\b(payment (successful|completed|received)|paid to|transaction (successful|id)|upi (ref|transaction)|utr)\b/,
  ),
  r("receipt", "quantity and rate", 2, /\b(qty|rate|mrp|item|description)\b.*\b(amount|amt|price|total)\b/),
];

const ALL_KINDS: DocKind[] = [
  "receipt",
  "bill",
  "invoice",
  "policy",
  "lease",
  "payslip",
  "statement",
  "identity",
  "other",
];

/** Count rows that start with a date and end with an amount: the shape of a statement. */
function datedRows(doc: OcrDocument, today: string): number {
  let n = 0;
  for (const l of doc.lines) {
    const d = findDates(l.text, today)[0];
    if (d && d.index < 6 && findMoney(l.text.slice(d.index + d.raw.length)).length > 0) n++;
  }
  return n;
}

export function classify(doc: OcrDocument, today: string): Classification {
  const text = doc.lines.map((l) => squash(l.text)).join("\n");
  const score = new Map<DocKind, number>();
  const reasons = new Map<DocKind, string[]>();
  for (const rule of RULES) {
    if (rule.re.test(text)) {
      score.set(rule.kind, (score.get(rule.kind) ?? 0) + rule.weight);
      reasons.set(rule.kind, [...(reasons.get(rule.kind) ?? []), rule.label]);
    }
  }

  // the shape of the page
  const priceLines = doc.lines.filter((l) => hasPriceShape(l.text)).length;
  const rows = datedRows(doc, today);
  if (rows >= 5) {
    score.set("statement", (score.get("statement") ?? 0) + 6);
    reasons.set("statement", [...(reasons.get("statement") ?? []), `${rows} dated rows with amounts`]);
  }
  if (priceLines >= 3 && doc.lines.length <= 60) {
    score.set("receipt", (score.get("receipt") ?? 0) + 2);
    reasons.set("receipt", [...(reasons.get("receipt") ?? []), `${priceLines} priced lines`]);
  }
  // a payment screenshot is short and has a single large amount
  if (
    doc.lines.length <= 25 &&
    /(₹|rs\.?|inr)\s*[\d,]+/.test(text) &&
    /\b(paid|payment|sent|received)\b/.test(text)
  ) {
    score.set("receipt", (score.get("receipt") ?? 0) + 2);
  }

  // an invoice and a receipt share words; "bill to" and terms push towards invoice, a till layout towards receipt
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (!top || top[1] < 4) {
    return {
      kind: "other",
      confidence: 0.4,
      alternatives: ranked.map(([kind, s]) => ({ kind, score: s })),
      reasons: ["It does not clearly look like a receipt, bill, policy, agreement, pay slip or statement."],
    };
  }
  const second = ranked[1]?.[1] ?? 0;
  const confidence = Math.min(0.98, top[1] / (top[1] + second + 3));
  return {
    kind: top[0],
    confidence: Math.round(confidence * 100) / 100,
    alternatives: ranked.slice(1).map(([kind, s]) => ({ kind, score: s })),
    reasons: reasons.get(top[0]) ?? [],
  };
}

export { ALL_KINDS };
