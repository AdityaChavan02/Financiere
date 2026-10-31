/**
 * Statement import: turn a table of text cells (from CSV or a spreadsheet) into normalised
 * transactions, safely and explainably.
 *
 * Flow (all pure functions; the API and the UI both reuse them):
 *   1. `inferLayout` / `analyzeStatement` (import/*) work the layout out from the data and its arithmetic; the
 *      older header-word helpers below stay for callers that map columns by hand
 *   2. `normalizeRows`     apply a mapping -> `ImportRow[]` with a per-row issue list
 *   3. `rowKey`            a stable duplicate key so re-importing the same statement adds nothing
 *   4. `verifyRunningBalance` integrity check: balance(n) = balance(n-1) + amount(n)
 *
 * A row that cannot be understood is reported with a reason and options; it is never silently dropped or guessed.
 */
import { addDays, type IsoDate } from "./dates.js";
import {
  balanceValue,
  cellText,
  detectDateOrder,
  findHeaderRow,
  flagSets,
  HEADER_WORDS,
  isBlankAmount,
  type ParsedAmount,
  parseAmountCell,
  readDateCell,
  signedValue,
  type TagMode,
  tagModeOf,
} from "./import/cells.js";
import { inferLayout } from "./import/layout.js";
import { formatMoney, money, parseMinor } from "./money.js";
import { normalizeText } from "./rules.js";

export { detectDateOrder, findHeaderRow };

export type Cell = string | number | null | undefined;
export type Table = Cell[][];

export interface ColumnMapping {
  date: number;
  description: number;
  /** Optional second text column (e.g. "Chq/Ref no"). */
  reference?: number;
  /** One amount column: signed, or unsigned together with `flag`, or carrying Dr/Cr in each cell. */
  amount?: number;
  /** Separate withdrawal/deposit columns. */
  debit?: number;
  credit?: number;
  balance?: number;
  /**
   * A column that says whether each amount is money out or money in ("Dr"/"Cr", "DEBIT"/"CREDIT", "W"/"D"),
   * used together with `amount`.
   */
  flag?: number;
  /** Lower-case words in the flag column that mean money out / money in. Common ones are known when omitted. */
  flagDebit?: string[];
  flagCredit?: string[];
  /** "dmy" (default, the Indian way) or "mdy". */
  dateOrder?: "dmy" | "mdy";
  /** When true, the amounts read from the file are flipped: money the file counts as in is money out. */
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
  /** The balance the statement prints after this row, in the statement's own terms; null when it prints none. */
  balanceMinor: bigint | null;
}

export interface RowError {
  line: number;
  reason: string;
}

/** What the person can choose to do about one row that cannot be read as it stands. */
export type Fix =
  | { action: "skip-row" }
  | { action: "use-previous-date" }
  | { action: "use-next-date" }
  | { action: "enter-value"; field: "date" | "amount" | "debit" | "credit" }
  | { action: "merge-into-previous-narration" };

export type RowIssueKind =
  | "missing-date"
  | "missing-amount"
  | "unreadable-date"
  | "unreadable-amount"
  | "both-debit-credit"
  | "duplicate-looking"
  | "wrapped-narration";

export interface RowIssue {
  /** 1-based row number in the source file. */
  line: number;
  kind: RowIssueKind;
  /** A plain sentence about the row. */
  text: string;
  /** The choices to offer. */
  options: Fix[];
  /** A blocking issue must be settled before the statement can be imported. */
  blocking: boolean;
}

/** A line the statement prints for its own bookkeeping ("Opening Balance", "Total"), kept so it can be cross-checked. */
export interface SummaryLine {
  line: number;
  label: string;
  balance: bigint | null;
}

/** Like findHeaderRow, but falls back to the first row when nothing looks like a header. */
export function detectHeaderRow(table: Table): number {
  return findHeaderRow(table) ?? Math.max(0, inferLayout(table)?.headerRow ?? 0);
}

/**
 * Guess the column roles. With only the header row it goes by header words. With the whole table as well it reads the
 * layout from the data and its arithmetic (works for any wording, any language, and files with no header at all),
 * and falls back to the words only for what the data could not settle.
 */
export function suggestMapping(headerCells: readonly Cell[], table?: Table): Partial<ColumnMapping> {
  const byWords = suggestByWords(headerCells);
  if (!table) return byWords;
  const layout = inferLayout(table);
  return layout ? { ...byWords, ...layout.mapping } : byWords;
}

function suggestByWords(headerCells: readonly Cell[]): Partial<ColumnMapping> {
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

/** A statement's own bookkeeping line, judged by what it starts with. */
const SUMMARY_LABEL =
  /^(total|grand total|sub ?total|page total|closing bal|opening bal|balance (b\/f|c\/f|brought|carried)|brought forward|carried forward|b\/f|c\/f|bal(ance)? (as on|at))/;
/** Text that is the bank talking, not a transaction continuing. */
const JUNK_LINE =
  /page \d+ (of|\/) \d+|computer generated|system generated|registered office|toll free|customer care|www\.|gstin|end of (the )?statement|\*{3,}|^this is\b|unless the constituent/;

export interface NormalizeOptions {
  /** Append a row that has only text, in the middle of the statement, to the narration above it. */
  wrapContinuations?: boolean;
}

export interface NormalizeResult {
  rows: ImportRow[];
  /** Blocking problems, as plain sentences (kept for callers that only list errors). */
  errors: RowError[];
  /** Everything that needs attention, with the choices to offer. */
  issues: RowIssue[];
  /** Rows skipped on purpose because they are empty / totals / footers / repeated headers. */
  skipped: number;
  /** Rows folded into the narration above them. */
  continued: number;
  /** Opening/closing/total lines the statement printed. */
  summaries: SummaryLine[];
}

/** A short run of words, as a narration wraps onto a second line (not a sentence of small print). */
const isFragment = (text: string) => text.length <= 40 && text.trim().split(/\s+/).length <= 5;

const flagWord = (text: string) => normalizeText(text).replace(/\./g, "").trim();

export function normalizeRows(
  table: Table,
  headerRow: number,
  mapping: ColumnMapping,
  currency: string,
  options: NormalizeOptions = {},
): NormalizeResult {
  const rows: ImportRow[] = [];
  const issues: RowIssue[] = [];
  const summaries: SummaryLine[] = [];
  let skipped = 0;
  let continued = 0;
  const order = mapping.dateOrder ?? "dmy";
  const moneyCols = [mapping.amount, mapping.debit, mapping.credit].filter(
    (c): c is number => c !== undefined,
  );
  const known =
    mapping.flag === undefined
      ? null
      : flagSets(table.slice(headerRow + 1).map((r) => flagWord(cellText(r[mapping.flag as number]))));
  const flagDebit = new Set(mapping.flagDebit ?? known?.out ?? []);
  const flagCredit = new Set(mapping.flagCredit ?? known?.in ?? []);

  // how each amount column's Dr/Cr tags are to be read, judged over the whole column
  const modes = new Map<number, TagMode>();
  for (const col of moneyCols) {
    const parsed: ParsedAmount[] = [];
    for (let i = headerRow + 1; i < table.length; i++) {
      const cell = table[i]?.[col];
      if (isBlankAmount(cellText(cell))) continue;
      const p = parseAmountCell(cell, currency);
      if (p) parsed.push(p);
    }
    modes.set(col, tagModeOf(parsed));
  }

  const rowKey = (r: readonly Cell[]) =>
    r
      .map((c) => normalizeText(cellText(c)))
      .filter(Boolean)
      .join("|");
  const headerKey = headerRow >= 0 ? rowKey(table[headerRow] ?? []) : null;

  // true while the row just before this one was a transaction (or its wrapped continuation)
  let adjacent = false;

  const issue = (line: number, kind: RowIssueKind, text: string, choices: Fix[], blocking = true) =>
    issues.push({ line, kind, text, options: choices, blocking });
  const summary = (line: number, label: string, r: readonly Cell[]) => {
    const b = mapping.balance === undefined ? "" : cellText(r[mapping.balance]);
    const p = isBlankAmount(b) ? null : parseAmountCell(r[mapping.balance as number], currency);
    summaries.push({ line, label, balance: p ? balanceValue(p) : null });
    skipped++;
  };

  for (let i = headerRow + 1; i < table.length; i++) {
    const r = table[i] ?? [];
    const line = i + 1;
    const followsTransaction = adjacent;
    adjacent = false;
    if (r.every((c) => cellText(c) === "")) {
      skipped++;
      continue;
    }
    // a statement ends with its own summary or legend block (opening, debits, credits, closing, counts). Nothing after
    // that marker is a transaction, and its numbers sit under labels on the row above, so they must not be read as rows.
    const firstText = normalizeText(cellText(r.find((c) => cellText(c) !== "")));
    if (/^(statement summary|legends?\b|end of statement|summary of)/.test(firstText)) {
      skipped += table.length - i;
      break;
    }
    if (headerKey !== null && rowKey(r) === headerKey) {
      skipped++; // the header repeated on a new page
      continue;
    }
    // page furniture: a row of column numbers (1, 2, 3 ...) under the header, or a printed-on / page / branch line.
    // Neither is a transaction, and neither may be glued onto the narration above as a wrapped line.
    const filled = r.map(cellText).filter((t) => t !== "");
    const firstRaw = (filled[0] ?? "").toLowerCase();
    if (
      (filled.length >= 3 && filled.every((t, k) => /^\d{1,2}$/.test(t) && Number(t) === Number(filled[0]) + k)) ||
      /^(generated on|printed on|page \d+|branch\s*:|this is a computer generated)/.test(firstRaw)
    ) {
      skipped++;
      continue;
    }
    const desc = cellText(r[mapping.description]);
    const label = normalizeText(desc || r.map(cellText).filter(Boolean).join(" "));
    const dateCell = r[mapping.date];
    const dateText = cellText(dateCell);
    // A value in an amount column is not enough to make a row a transaction: statement
    // banners and masked cover rows often contain stars or other non-money text.
    const hasAmount = moneyCols.some((c) => {
      if (isBlankAmount(cellText(r[c]))) return false;
      const p = parseAmountCell(r[c], currency);
      return p !== null && p.mag !== 0n;
    });

    if (dateText === "") {
      // Footers ("Total", "Closing balance"), disclaimers and wrapped narrations carry no amount. A row that does
      // carry one is a real transaction whose date cell was blank or merged, so it is reported, never dropped.
      if (SUMMARY_LABEL.test(label)) {
        summary(line, label, r);
      } else if (hasAmount) {
        issue(line, "missing-date", `Has an amount but no date ("${desc || "no description"}")`, [
          { action: "enter-value", field: "date" },
          { action: "use-previous-date" },
          { action: "use-next-date" },
          { action: "skip-row" },
        ]);
      } else if (
        options.wrapContinuations &&
        followsTransaction &&
        rows.length > 0 &&
        !JUNK_LINE.test(label) &&
        isFragment(desc || r.map(cellText).filter(Boolean).join(" "))
      ) {
        // a wrapped narration: a short piece of text straight under a transaction, with nothing else on its line
        const text = (desc || r.map(cellText).filter(Boolean).join(" ")).replace(/\s+/g, " ");
        const prev = rows[rows.length - 1] as ImportRow;
        prev.description = `${prev.description} ${text}`.trim();
        continued++;
        adjacent = true;
      } else skipped++;
      continue;
    }

    const date = readDateCell(dateCell, order);
    if (!date) {
      if (SUMMARY_LABEL.test(normalizeText(dateText)) || SUMMARY_LABEL.test(label)) {
        summary(line, label, r);
      } else if (!hasAmount) {
        skipped++; // text sitting in the date column with no amount: page furniture
      } else {
        issue(line, "unreadable-date", `Unreadable date "${dateText}"`, [
          { action: "enter-value", field: "date" },
          { action: "skip-row" },
        ]);
      }
      continue;
    }

    // A line that holds nothing but dates (and perhaps a serial number) is the "as on" or "downloaded on" line a bank prints
    // above or below its table, not a payment whose amount went missing: a real transaction always says what it was for.
    if (
      !hasAmount &&
      (mapping.balance === undefined || isBlankAmount(cellText(r[mapping.balance]))) &&
      filled.every((t) => /^\d{1,4}$/.test(t) || readDateCell(t, order) !== null)
    ) {
      skipped++;
      continue;
    }

    let amountMinor: bigint;
    if (mapping.amount !== undefined) {
      const raw = cellText(r[mapping.amount]);
      if (isBlankAmount(raw)) {
        if (SUMMARY_LABEL.test(label)) summary(line, label, r);
        else
          issue(line, "missing-amount", `Missing amount ("${desc || "no description"}")`, [
            { action: "enter-value", field: "amount" },
            { action: "skip-row" },
          ]);
        continue;
      }
      const p = parseAmountCell(r[mapping.amount], currency);
      if (p === null) {
        issue(line, "unreadable-amount", `Unreadable amount "${raw}"`, [
          { action: "enter-value", field: "amount" },
          { action: "skip-row" },
        ]);
        continue;
      }
      if (mapping.flag !== undefined) {
        const word = flagWord(cellText(r[mapping.flag]));
        const out = flagDebit.has(word);
        if (!out && !flagCredit.has(word)) {
          issue(
            line,
            "unreadable-amount",
            `Unreadable money-out/money-in marker "${cellText(r[mapping.flag])}"`,
            [{ action: "enter-value", field: "amount" }, { action: "skip-row" }],
          );
          continue;
        }
        amountMinor = out ? -p.mag : p.mag;
      } else amountMinor = signedValue(p, modes.get(mapping.amount) ?? "plain");
    } else {
      const debitText = mapping.debit === undefined ? "" : cellText(r[mapping.debit]);
      const creditText = mapping.credit === undefined ? "" : cellText(r[mapping.credit]);
      const debit = isBlankAmount(debitText) ? null : parseAmountCell(r[mapping.debit as number], currency);
      const credit = isBlankAmount(creditText)
        ? null
        : parseAmountCell(r[mapping.credit as number], currency);
      const debitBad = !isBlankAmount(debitText) && debit === null;
      const creditBad = !isBlankAmount(creditText) && credit === null;
      if (debitBad || creditBad) {
        issue(line, "unreadable-amount", `Unreadable amount "${debitBad ? debitText : creditText}"`, [
          { action: "enter-value", field: debitBad ? "debit" : "credit" },
          { action: "skip-row" },
        ]);
        continue;
      }
      if (debit !== null && credit !== null && debit.mag !== 0n && credit.mag !== 0n) {
        issue(line, "both-debit-credit", "Both debit and credit are filled", [
          { action: "enter-value", field: "debit" },
          { action: "enter-value", field: "credit" },
          { action: "skip-row" },
        ]);
        continue;
      }
      if (debit === null && credit === null) {
        if (SUMMARY_LABEL.test(label)) summary(line, label, r);
        else
          issue(line, "missing-amount", `Missing amount ("${desc || "no description"}")`, [
            { action: "enter-value", field: "debit" },
            { action: "enter-value", field: "credit" },
            { action: "skip-row" },
          ]);
        continue;
      }
      amountMinor = (credit?.mag ?? 0n) - (debit?.mag ?? 0n);
    }
    if (mapping.invertSign) amountMinor = -amountMinor;

    let balanceMinor: bigint | null = null;
    if (mapping.balance !== undefined) {
      const b = cellText(r[mapping.balance]);
      if (!isBlankAmount(b)) {
        const p = parseAmountCell(r[mapping.balance], currency);
        balanceMinor = p ? balanceValue(p) : null;
      }
    }
    adjacent = true;
    rows.push({
      line,
      date,
      description: desc.replace(/\s+/g, " "),
      reference: mapping.reference === undefined ? "" : cellText(r[mapping.reference]),
      amountMinor,
      balanceMinor,
    });
  }
  const errors = issues.filter((x) => x.blocking).map((x) => ({ line: x.line, reason: x.text }));
  return { rows, errors, issues, skipped, continued, summaries };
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
  /** The file line of that row, for the person. */
  firstBreakLine: number | null;
  checked: number;
}

/**
 * Verify balance(n) === balance(n-1) + amount(n) for consecutive rows that carry a balance.
 * Detects silently mis-read numbers (the weak spot of OCR) and wrong sign conventions.
 */
export function verifyRunningBalance(rows: readonly ImportRow[]): BalanceCheck {
  // a statement may list oldest first or newest first; either order that adds up all the way through is accepted
  const forward = verifyInOrder(rows);
  if (forward.ok) return forward;
  const backward = verifyInOrder([...rows].reverse());
  return backward.ok ? backward : forward;
}

function verifyInOrder(rows: readonly ImportRow[]): BalanceCheck {
  // every row moves the balance, including rows whose balance cell is blank: they still count towards the next
  // printed balance (the same rule deriveOpening uses), so a blank cell is not mistaken for a broken chain
  let running: bigint | null = null;
  let index = -1;
  let checked = 0;
  for (const r of rows) {
    if (running === null) {
      if (r.balanceMinor === null) continue;
      running = r.balanceMinor;
      index = 0;
      continue;
    }
    running += r.amountMinor;
    if (r.balanceMinor === null) continue;
    checked++;
    index++;
    if (running !== r.balanceMinor) return { ok: false, firstBreakIndex: index, firstBreakLine: r.line, checked };
    running = r.balanceMinor;
  }
  return { ok: true, firstBreakIndex: null, firstBreakLine: null, checked };
}

export type OpeningResult =
  | {
      ok: true;
      /** Balance before the first transaction, in the app's own sign (money owed is negative). */
      openingMinor: bigint;
      /** The day before the earliest transaction, so the opening balance sits just before the statement. */
      openingDate: IsoDate;
      newestFirst: boolean;
      /** The statement's balance goes up when money goes out (a card or loan statement). */
      owedShownPositive: boolean;
      /** How many pairs of consecutive rows were checked against each other (0 means a single row). */
      checked: number;
    }
  | { ok: false; reason: "no-balance" | "does-not-reconcile" };

/**
 * Work out where the account stood before the first transaction, from the statement's own balance column:
 * the balance after the first transaction, with that transaction taken back out (a withdrawal is added back,
 * a deposit is taken off). The file may list oldest or newest first, and a card or loan statement may show what
 * is owed as a positive number; each of those is tried and only one that makes every row agree with the row
 * before it is accepted, so a wrong guess cannot slip through.
 */
export function deriveOpening(rows: readonly ImportRow[]): OpeningResult {
  if (rows.length === 0 || (rows[0]?.balanceMinor === null && rows[rows.length - 1]?.balanceMinor === null))
    return { ok: false, reason: "no-balance" };
  for (const newestFirst of [false, true]) {
    const chronological = newestFirst ? [...rows].reverse() : rows;
    const first = chronological[0] as ImportRow;
    if (first.balanceMinor === null) continue;
    for (const sign of [1n, -1n]) {
      // follow the money from the first row's balance: every row's amount moves it, and wherever the statement
      // prints a balance it must agree (rows without a printed balance still count towards the next one)
      let running = sign * first.balanceMinor;
      let checked = 0;
      let fits = true;
      for (const r of chronological.slice(1)) {
        running += r.amountMinor;
        if (r.balanceMinor === null) continue;
        checked++;
        if (running !== sign * r.balanceMinor) {
          fits = false;
          break;
        }
      }
      if (!fits) continue;
      const earliest = chronological.map((r) => r.date).reduce((a, b) => (b < a ? b : a));
      return {
        ok: true,
        openingMinor: sign * first.balanceMinor - first.amountMinor,
        openingDate: addDays(earliest, -1),
        newestFirst,
        owedShownPositive: sign === -1n,
        checked,
      };
    }
  }
  return { ok: false, reason: "does-not-reconcile" };
}

/** A sentence for the person when the chosen date order is not backed by the file, or null when it is fine. */
export function dateOrderWarning(
  table: Table,
  headerRow: number,
  mapping: Partial<ColumnMapping>,
): string | null {
  if (mapping.date === undefined) return null;
  const found = detectDateOrder(table.slice(headerRow + 1), mapping.date);
  const chosen = mapping.dateOrder ?? "dmy";
  const name = (o: string) => (o === "dmy" ? "day first" : "month first");
  if (found === "none") return null;
  if (found === "ambiguous")
    return "These dates could be read either way round (day first or month first). Check that the first rows show the right dates before importing.";
  return found === chosen
    ? null
    : `The dates in this file are written ${name(found)}, but the date format is set to ${name(chosen)}. Change the date format.`;
}

const OPENING_LABEL = /\b(opening|beginning|brought forward)\b.*\bbal|\bb\/f\b/;
const CLOSING_LABEL = /\b(closing|ending|carried forward)\b.*\bbal|\bc\/f\b/;

/** The opening and closing balances a statement states in words ("Opening Balance", "Closing Balance: 9,550.00"). */
export function findStatementSummary(table: Table, currency: string): { opening?: bigint; closing?: bigint } {
  const out: { opening?: bigint; closing?: bigint } = {};
  for (const row of table) {
    for (let j = 0; j < row.length; j++) {
      const text = cellText(row[j]);
      const label = normalizeText(text);
      const kind = OPENING_LABEL.test(label) ? "opening" : CLOSING_LABEL.test(label) ? "closing" : null;
      if (!kind || (kind === "opening" && out.opening !== undefined)) continue;
      const inCell = text.includes(":") ? parseMinor(text.slice(text.indexOf(":") + 1), currency) : null;
      let value = inCell;
      for (let k = j + 1; value === null && k < row.length; k++) {
        const t = cellText(row[k]);
        if (t !== "") value = parseMinor(t, currency);
      }
      if (value !== null) out[kind] = value; // the last closing balance wins, the first opening
      break;
    }
  }
  return out;
}

/** A sentence when the statement states an opening balance that the balance column does not agree with. */
export function openingMismatch(
  stated: bigint | undefined,
  derived: bigint,
  currency: string,
): string | null {
  if (stated === undefined || stated === derived || stated === -derived) return null;
  const f = (m: bigint) => formatMoney(money(m, currency));
  return `The statement says the opening balance is ${f(stated)}, but its balance column works out to ${f(derived)}. Check the first rows before importing.`;
}
