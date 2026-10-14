/**
 * Statement import: turn a table of text cells (from CSV or a spreadsheet) into normalised
 * transactions, safely and explainably.
 *
 * Flow (all pure functions; the API and the UI both reuse them):
 *   1. `detectHeaderRow`   find the real header row (banks put logos/addresses above it)
 *   2. `suggestMapping`    guess which column is date / description / debit / credit / amount / balance
 *   3. `normalizeRows`     apply a mapping -> `ImportRow[]` with a per-row error list
 *   4. `rowKey`            a stable duplicate key so re-importing the same statement adds nothing
 *   5. `verifyRunningBalance` optional integrity check: balance(n) = balance(n-1) + amount(n)
 *
 * A row that cannot be understood is reported with a reason; it is never silently dropped or guessed.
 */
import { type IsoDate, parseDate } from "./dates.js";
import { parseMinor } from "./money.js";
import { normalizeText } from "./rules.js";

export type Cell = string | number | null | undefined;
export type Table = Cell[][];

export interface ColumnMapping {
  date: number;
  description: number;
  /** Optional second text column (e.g. "Chq/Ref no"). */
  reference?: number;
  /** Mode A: one signed amount column. */
  amount?: number;
  /** Mode B: separate withdrawal/deposit columns. */
  debit?: number;
  credit?: number;
  balance?: number;
  /** "dmy" (default) or "mdy". */
  dateOrder?: "dmy" | "mdy";
  /** Mode A only: when true, positive numbers in the amount column are money OUT (some card statements). */
  invertSign?: boolean;
}

export interface ImportRow {
  /** 1-based row number in the source file (for error messages). */
  line: number;
  date: IsoDate;
  description: string;
  reference: string;
  /** Signed minor units: negative = money out. */
  amountMinor: bigint;
  balanceMinor: bigint | null;
}

export interface RowError {
  line: number;
  reason: string;
}

const HEADER_WORDS: Record<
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

function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  return String(c).trim();
}

/** The first of the first 40 rows that looks like a header (has a date-ish word and an amount-ish word). */
export function detectHeaderRow(table: Table): number {
  const limit = Math.min(table.length, 40);
  for (let i = 0; i < limit; i++) {
    const cells = (table[i] ?? []).map((c) => normalizeText(cellText(c)));
    const hasDate = cells.some((c) => HEADER_WORDS.date.some((re) => re.test(c)));
    const hasMoney = cells.some((c) =>
      [...HEADER_WORDS.amount, ...HEADER_WORDS.debit, ...HEADER_WORDS.credit].some((re) => re.test(c)),
    );
    if (hasDate && hasMoney) return i;
  }
  return 0;
}

export function suggestMapping(headerCells: readonly Cell[]): Partial<ColumnMapping> {
  const cells = headerCells.map((c) => normalizeText(cellText(c)));
  const find = (res: RegExp[], skip: number[] = []): number | undefined => {
    const i = cells.findIndex((c, idx) => !skip.includes(idx) && res.some((re) => re.test(c)));
    return i >= 0 ? i : undefined;
  };
  const date = find(HEADER_WORDS.date);
  const taken = date === undefined ? [] : [date];
  const description = find(HEADER_WORDS.description, taken);
  const debit = find(HEADER_WORDS.debit, taken);
  const credit = find(HEADER_WORDS.credit, taken);
  const balance = find(HEADER_WORDS.balance, taken);
  const amount = debit === undefined && credit === undefined ? find(HEADER_WORDS.amount, taken) : undefined;
  const reference = find(HEADER_WORDS.reference, [
    ...taken,
    ...(description === undefined ? [] : [description]),
  ]);
  const out: Partial<ColumnMapping> = {};
  if (date !== undefined) out.date = date;
  if (description !== undefined) out.description = description;
  if (reference !== undefined) out.reference = reference;
  if (amount !== undefined) out.amount = amount;
  if (debit !== undefined) out.debit = debit;
  if (credit !== undefined) out.credit = credit;
  if (balance !== undefined) out.balance = balance;
  return out;
}

export function isCompleteMapping(m: Partial<ColumnMapping>): m is ColumnMapping {
  return (
    m.date !== undefined &&
    m.description !== undefined &&
    (m.amount !== undefined || m.debit !== undefined || m.credit !== undefined)
  );
}

export interface NormalizeResult {
  rows: ImportRow[];
  errors: RowError[];
  /** Rows skipped on purpose because they are empty / totals / footers. */
  skipped: number;
}

export function normalizeRows(
  table: Table,
  headerRow: number,
  mapping: ColumnMapping,
  currency: string,
): NormalizeResult {
  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  let skipped = 0;
  for (let i = headerRow + 1; i < table.length; i++) {
    const r = table[i] ?? [];
    const line = i + 1;
    const dateText = cellText(r[mapping.date]);
    const desc = cellText(r[mapping.description]);
    const allBlank = r.every((c) => cellText(c) === "");
    if (allBlank) {
      skipped++;
      continue;
    }
    if (dateText === "") {
      // statement footers: "Closing balance", "Total", disclaimers
      skipped++;
      continue;
    }
    const date = parseDate(dateText, { order: mapping.dateOrder ?? "dmy" });
    if (!date) {
      // A line that has no parseable date but looks like a continuation of a wrapped narration.
      errors.push({ line, reason: `Unreadable date "${dateText}"` });
      continue;
    }
    let amountMinor: bigint | null = null;
    if (mapping.amount !== undefined) {
      const raw = cellText(r[mapping.amount]);
      const parsed = raw === "" ? null : parseMinor(raw, currency);
      if (parsed === null) {
        errors.push({ line, reason: `Unreadable amount "${raw}"` });
        continue;
      }
      amountMinor = mapping.invertSign ? -parsed : parsed;
    } else {
      const debitText = mapping.debit === undefined ? "" : cellText(r[mapping.debit]);
      const creditText = mapping.credit === undefined ? "" : cellText(r[mapping.credit]);
      const debit = debitText === "" ? 0n : parseMinor(debitText, currency);
      const credit = creditText === "" ? 0n : parseMinor(creditText, currency);
      if (debit === null || credit === null) {
        errors.push({ line, reason: `Unreadable amount "${debit === null ? debitText : creditText}"` });
        continue;
      }
      if (debit !== 0n && credit !== 0n) {
        errors.push({ line, reason: "Both debit and credit are filled" });
        continue;
      }
      // debit/credit columns hold positive numbers: debit = out
      amountMinor = credit - (debit < 0n ? -debit : debit);
      if (debit === 0n && credit === 0n) {
        skipped++;
        continue;
      }
    }
    let balanceMinor: bigint | null = null;
    if (mapping.balance !== undefined) {
      const b = cellText(r[mapping.balance]);
      balanceMinor = b === "" ? null : parseMinor(b, currency);
    }
    rows.push({
      line,
      date,
      description: desc.replace(/\s+/g, " "),
      reference: mapping.reference === undefined ? "" : cellText(r[mapping.reference]),
      amountMinor,
      balanceMinor,
    });
  }
  return { rows, errors, skipped };
}

/**
 * Stable duplicate key for one imported row. Two genuinely different rows can share date, text and
 * amount (two identical coffees), so an occurrence counter within the file is part of the key:
 * the Nth identical row of a statement always gets the same key on every re-import.
 */
export function rowKeys(rows: readonly ImportRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = [
      r.date,
      r.amountMinor.toString(),
      normalizeText(r.description),
      normalizeText(r.reference),
    ].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}|${n}`;
  });
}

export interface BalanceCheck {
  ok: boolean;
  /** Index (0-based, among rows that have balances) of the first row that does not reconcile. */
  firstBreakIndex: number | null;
  checked: number;
}

/**
 * Verify balance(n) === balance(n-1) + amount(n) for consecutive rows that carry a balance.
 * Detects silently mis-read numbers (the weak spot of OCR) and wrong sign conventions.
 */
export function verifyRunningBalance(rows: readonly ImportRow[]): BalanceCheck {
  const withBalance = rows.filter((r) => r.balanceMinor !== null);
  let checked = 0;
  for (let i = 1; i < withBalance.length; i++) {
    const prev = withBalance[i - 1] as ImportRow;
    const cur = withBalance[i] as ImportRow;
    if (prev.balanceMinor === null || cur.balanceMinor === null) continue;
    checked++;
    if (prev.balanceMinor + cur.amountMinor !== cur.balanceMinor) {
      return { ok: false, firstBreakIndex: i, checked };
    }
  }
  return { ok: true, firstBreakIndex: null, checked };
}
