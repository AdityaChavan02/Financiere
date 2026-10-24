/**
 * Reading single spreadsheet cells: amounts in every style banks print them, and dates that arrive as numbers.
 * No bank names and no English header words here: only what the cell itself says.
 */
import { excelSerialToIso, type IsoDate, parseDate } from "../dates.js";
import type { Cell, ColumnMapping, Table } from "../importing.js";
import { parseMinor } from "../money.js";
import { normalizeText } from "../rules.js";

/** Words that usually label a column. A hint and a tie-breaker only: the arithmetic of the data decides. */
export const HEADER_WORDS: Record<
  keyof Pick<ColumnMapping, "date" | "description" | "reference" | "amount" | "debit" | "credit" | "balance">,
  RegExp[]
> = {
  date: [/^(txn|transaction|value|posting|post)?\s*date$/, /^date$/, /^tran date$/, /^value dt$/],
  description: [/narration|description|particulars|details|remarks|transaction remarks|merchant|payee/],
  reference: [/chq|cheque|ref(erence)?( no)?|utr|txn id|transaction id/],
  amount: [/^amount( \(inr\))?$/, /^transaction amount/, /^amt$/],
  debit: [/withdraw|debit|dr\b|paid out|money out/],
  credit: [/deposit|credit|cr\b|paid in|money in/],
  balance: [/balance|closing bal/],
};

/** The first of the first 40 rows that looks like a header (has a date-ish word and an amount-ish word), or null. */
export function findHeaderRow(table: Table): number | null {
  const limit = Math.min(table.length, 40);
  for (let i = 0; i < limit; i++) {
    const cells = (table[i] ?? []).map((c) => normalizeText(cellText(c)));
    const hasDate = cells.some((c) => HEADER_WORDS.date.some((re) => re.test(c)));
    const hasMoney = cells.some((c) =>
      [...HEADER_WORDS.amount, ...HEADER_WORDS.debit, ...HEADER_WORDS.credit].some((re) => re.test(c)),
    );
    if (hasDate && hasMoney) return i;
  }
  return null;
}

/**
 * Whether the dates in a column are written day first or month first, judged from the data: a number above 12 in
 * the first or second place settles it. "none" when no date is written as numbers (ISO or "1 Apr 2026" cannot swap).
 */
export function detectDateOrder(table: Table, dateColumn: number): "dmy" | "mdy" | "ambiguous" | "none" {
  let first = false;
  let second = false;
  let seen = 0;
  for (const row of table) {
    const m = /^(\d{1,2})[/.-]\s*(\d{1,2})[/.-]/.exec(cellText(row[dateColumn]));
    if (!m) continue;
    seen++;
    if (Number(m[1]) > 12) first = true;
    if (Number(m[2]) > 12) second = true;
  }
  if (seen === 0) return "none";
  return first === second ? "ambiguous" : first ? "dmy" : "mdy";
}

/** Cell text, trimmed. Spreadsheet numbers come out as tidy decimals ("9550.5", not "9550.500000000001"). */
export function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  if (typeof c === "number") {
    if (!Number.isFinite(c)) return "";
    if (Number.isInteger(c)) return String(c);
    const cents = Math.round(c * 100);
    return Math.abs(c * 100 - cents) < 1e-6 ? (cents / 100).toFixed(2) : String(c);
  }
  return String(c).trim();
}

/** A placeholder some banks print where there is no amount: "-", "--", "NIL", "N/A". */
export function isBlankAmount(text: string): boolean {
  return text === "" || /^(-+|nil|n\/a|na|null|none|\.)$/i.test(text.trim());
}

export type Tag = "dr" | "cr" | null;

export interface ParsedAmount {
  /** Size of the amount, never negative. */
  mag: bigint;
  /** A minus sign, brackets or a trailing minus was printed. */
  neg: boolean;
  /** "Dr" or "Cr" written before or after the number, in any of the usual ways ("1,000.00Dr", "(Cr)", "CR."). */
  tag: Tag;
}

const SUFFIX = /^(.*\d)\s*\(?\s*(dr|cr|debit|credit)\s*\)?\.?$/i;
const PREFIX = /^\(?\s*(dr|cr|debit|credit)\s*\)?\.?\s*[:-]?\s*(\d.*)$/i;

/** One amount cell, or null when it is not an unambiguous amount. Empty and placeholder cells are the caller's to check. */
export function parseAmountCell(c: Cell, currency: string): ParsedAmount | null {
  let text = cellText(c).normalize("NFKC");
  let tag: Tag = null;
  const suffix = SUFFIX.exec(text);
  const prefix = suffix ? null : PREFIX.exec(text);
  const hit = suffix ?? prefix;
  if (hit) {
    const word = (suffix ? suffix[2] : prefix?.[1])?.toLowerCase() ?? "";
    tag = word.startsWith("d") ? "dr" : "cr";
    text = (suffix ? suffix[1] : prefix?.[2]) ?? "";
  }
  const value = parseMinor(text, currency);
  if (value === null) return null;
  return { mag: value < 0n ? -value : value, neg: value < 0n, tag };
}

/**
 * How the Dr/Cr tags in one column are to be read.
 *  - tagged: both appear, or it is a balance column: Dr is money out (negative), Cr is money in.
 *  - credit-only: only Cr appears (a card statement): untagged amounts are charges, so money out.
 *  - debit-only: only Dr appears: untagged amounts are credits, so money in.
 *  - plain: no tags; the printed sign decides.
 */
export type TagMode = "tagged" | "credit-only" | "debit-only" | "plain";

export function tagModeOf(cells: readonly ParsedAmount[]): TagMode {
  const dr = cells.some((p) => p.tag === "dr");
  const cr = cells.some((p) => p.tag === "cr");
  if (dr && cr) return "tagged";
  if (cr) return "credit-only";
  if (dr) return "debit-only";
  return "plain";
}

/** The signed movement one cell stands for (money in positive), under the column's tag mode. */
export function signedValue(p: ParsedAmount, mode: TagMode): bigint {
  const printed = p.neg ? -p.mag : p.mag;
  if (mode === "tagged") return p.tag === "dr" ? -p.mag : p.tag === "cr" ? p.mag : printed;
  if (mode === "credit-only") return p.tag === "cr" ? p.mag : -printed;
  if (mode === "debit-only") return p.tag === "dr" ? -p.mag : printed;
  return printed;
}

/** A balance cell: Cr is a positive balance, Dr an overdrawn one. */
export function balanceValue(p: ParsedAmount): bigint {
  return signedValue(p, "tagged");
}

/** A date cell: text in any common format, or a spreadsheet day number. */
export function readDateCell(c: Cell, order: "dmy" | "mdy"): IsoDate | null {
  const text = cellText(c);
  // a five-digit number in a date column is a spreadsheet day number, whether it arrived as a number or as text
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const fromSerial = excelSerialToIso(Number(text));
    if (fromSerial) return fromSerial;
  }
  return parseDate(text, { order });
}

/**
 * Which words in a money-out/money-in marker column mean out and which mean in. "D" is normally Debit, but in a
 * column that also uses "W" it is Deposit (W/D = withdrawal/deposit).
 */
export function flagSets(words: Iterable<string>): { out: Set<string>; in: Set<string> } {
  const seen = new Set(words);
  if (seen.has("w") && seen.has("d") && !seen.has("dr") && !seen.has("cr"))
    return { out: new Set(["w", "wdl", "withdrawal"]), in: new Set(["d", "dep", "deposit"]) };
  return {
    out: new Set([
      "dr",
      "d",
      "debit",
      "db",
      "withdrawal",
      "wdl",
      "w",
      "out",
      "paid out",
      "purchase",
      "charge",
    ]),
    in: new Set(["cr", "c", "credit", "deposit", "dep", "in", "paid in", "payment", "refund"]),
  };
}

/** Words in a narration that say which way the money went. A hint for settling doubt, never the arithmetic. */
export const INFLOW_CUE =
  /\b(salary|sal cr|interest (paid|credit|credited)|int pd|credit interest|refund|cashback|reversal|dividend|received from|payment received|thank you)\b/;
export const OUTFLOW_CUE =
  /\b(swiggy|zomato|amazon|flipkart|uber|ola|petrol|fuel|atm|wdl|emi|rent|electricity|recharge|netflix|insurance|premium|restaurant|pharmacy|grocery|bigbasket|dmart|bill ?pay|bescom|airtel|jio)\b/;
