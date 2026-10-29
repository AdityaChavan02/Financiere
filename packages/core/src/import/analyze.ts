/**
 * One call that reads a statement end to end: its layout, every row, every problem with the choices to offer, and
 * whether the statement adds up. A statement that does not add up is never "close enough": the break is located and
 * the most likely cause is named with a concrete way to fix it.
 */
import { addDays, type IsoDate } from "../dates.js";
import {
  type ColumnMapping,
  detectDateOrder,
  type Fix,
  findStatementSummary,
  type ImportRow,
  normalizeRows,
  type RowIssue,
  type SummaryLine,
  type Table,
} from "../importing.js";
import { formatMoney, money } from "../money.js";
import { cellText, INFLOW_CUE, OUTFLOW_CUE, readDateCell } from "./cells.js";
import { inferLayout, type Layout } from "./layout.js";

export interface AnalyzeOptions {
  currency?: string;
  /** What the person said the account is ("credit_card", "loan", "bank", ...). */
  accountKind?: string;
  /** Column choices the person made by hand; they win over what was inferred. */
  mapping?: Partial<ColumnMapping>;
  headerRow?: number;
}

export type Suggestion =
  | { action: "flip-sign"; line: number }
  | { action: "skip-row"; line: number }
  | { action: "insert-row"; afterLine: number; amountMinor: bigint }
  | { action: "swap-debit-credit" }
  | { action: "use-balance-column"; column: number }
  | { action: "reorder-rows"; lines: [number, number] };

export interface Diagnosis {
  kind:
    | "sign-flipped"
    | "missing-row"
    | "extra-row"
    | "swapped-columns"
    | "balance-column"
    | "row-order"
    | "opening-mismatch"
    | "closing-mismatch"
    | "unexplained";
  /** The row the break shows at (1-based file line), or null when it is about the statement as a whole. */
  line: number | null;
  /** A plain sentence for the person. */
  message: string;
  suggestion?: Suggestion;
  /** 0..1: how sure this is the cause. */
  confidence: number;
}

export type Reconciliation =
  | {
      status: "verified";
      /** How many pairs of printed balances were checked against each other. */
      checked: number;
      /** The balance before the first row, in the app's own sign (money owed is negative). */
      openingMinor: bigint;
      /** The day before the earliest transaction. */
      openingDate: IsoDate;
      closingMinor: bigint;
      newestFirst: boolean;
      balanceSign: 1 | -1;
      notes: string[];
    }
  | {
      status: "unverified";
      reason: "no-balance-column" | "too-few-balances";
      notes: string[];
    }
  | {
      status: "broken";
      checked: number;
      firstBreakLine: number;
      mismatches: number;
      diagnoses: Diagnosis[];
      newestFirst: boolean;
      balanceSign: 1 | -1;
    };

export interface Analysis {
  layout: Layout | null;
  /** In the order the file lists them. */
  rows: ImportRow[];
  /** Oldest first (same-day rows in the order their balances show). */
  chronological: ImportRow[];
  issues: RowIssue[];
  reconciliation: Reconciliation;
  warnings: string[];
  skipped: number;
  /** True when nothing blocks the import: no blocking issue and the statement is not broken. */
  canCommit: boolean;
}

const fmt = (v: bigint, currency: string) => formatMoney(money(v < 0n ? -v : v, currency));
const abs = (v: bigint) => (v < 0n ? -v : v);

/**
 * Rows made only of stars, rules or dashes (a masked divider under the header, a line of "=====") say nothing. They are
 * blanked, keeping their position so line numbers still match the file, because on a short statement they can throw
 * the layout detection off and make a real statement look like "not a bank statement".
 */
function blankDecorations(table: Table): Table {
  return table.map((r) => {
    const filled = r.map(cellText).filter((t) => t !== "");
    const decorative = filled.length > 0 && r.every((c) => /^[*=_ .-]*$/.test(cellText(c)));
    // a row of column numbers (1, 2, 3 ...) printed under the header
    const columnNumbers =
      filled.length >= 3 && filled.every((t, k) => /^\d{1,2}$/.test(t) && Number(t) === Number(filled[0]) + k);
    return decorative || columnNumbers ? r.map(() => "") : r;
  });
}

/**
 * A statement ends at its own summary or legend block (opening, debits, credits, closing, counts). Those numbers sit
 * under labels on the row above, so left in they look like data and confuse the layout detection. Same marker the
 * row reader stops at (see normalizeRows).
 */
function cutAtSummary(table: Table): Table {
  const end = table.findIndex((r) => {
    const first = cellText(r.find((c) => cellText(c) !== "")).toLowerCase().trim();
    return /^(statement summary|legends?\b|end of statement|summary of)/.test(first);
  });
  return end < 0 ? table : table.slice(0, end);
}

/**
 * The table as the layout detection should see it: decorative rows blanked and the summary block cut off. Everything
 * that judges whether a sheet is a statement (the sheet picker in the file reader as well as the analyser) must use
 * this, so they cannot disagree about the same file.
 */
export function cleanStatementTable(table: Table): Table {
  return cutAtSummary(blankDecorations(table));
}

export function analyzeStatement(input: Table, options: AnalyzeOptions = {}): Analysis {
  const table = cleanStatementTable(input);
  const currency = options.currency ?? "INR";
  let layout = inferLayout(table, {
    currency,
    accountKind: options.accountKind,
    headerRow: options.headerRow,
  });
  if (layout && options.mapping) layout = { ...layout, mapping: { ...layout.mapping, ...options.mapping } };
  if (!layout)
    return {
      layout: null,
      rows: [],
      chronological: [],
      issues: [],
      reconciliation: { status: "unverified", reason: "no-balance-column", notes: [] },
      warnings: ["No dates and amounts could be found in this file. Is it a bank statement?"],
      skipped: 0,
      canCommit: false,
    };
  return analyseWith(table, layout, currency);
}

function analyseWith(table: Table, layout: Layout, currency: string): Analysis {
  const res = normalizeRows(table, layout.headerRow, layout.mapping, currency, { wrapContinuations: true });
  const issues = [...res.issues];
  const warnings = [...layout.notes];

  const order = detectDateOrder(table.slice(layout.headerRow + 1), layout.mapping.date);
  if (order === "ambiguous")
    warnings.push("The dates are read as DD/MM/YYYY (day first), the usual way in India.");

  const stated = statedBalances(table, res.rows, res.summaries, currency);
  const rec = reconcile(res.rows, {
    currency,
    newestFirst: layout.newestFirst,
    balanceSign: layout.balanceSign,
    stated,
  });
  let reconciliation = rec.reconciliation;
  if (reconciliation.status === "broken" && layout.mapping.balance !== undefined) {
    const better = betterBalanceColumn(table, layout, currency);
    if (better !== null)
      reconciliation.diagnoses.unshift({
        kind: "balance-column",
        line: null,
        message: `Column ${better + 1} follows from the amounts and the chosen balance column does not. It is probably the real balance column.`,
        suggestion: { action: "use-balance-column", column: better },
        confidence: 0.8,
      });
  }
  if (reconciliation.status === "verified") reconciliation = checkPolarity(reconciliation, rec.chronological);
  else if (reconciliation.status === "unverified" && polarityContradicts(rec.chronological))
    warnings.push(POLARITY_MESSAGE);

  if (reconciliation.status === "unverified") {
    for (const issue of duplicateLooking(res.rows)) issues.push(issue);
    warnings.push(
      "This statement has no balance column to check against, so the import cannot be proven correct.",
    );
  }
  if (
    layout.basis === "structure" &&
    layout.mapping.balance !== undefined &&
    reconciliation.status === "verified"
  )
    warnings.push("The balance column was chosen by its look; the amounts match it.");

  return {
    layout,
    rows: res.rows,
    chronological: rec.chronological,
    issues,
    reconciliation,
    warnings,
    skipped: res.skipped,
    canCommit: res.rows.length > 0 && !issues.some((i) => i.blocking) && reconciliation.status !== "broken",
  };
}

/** The balances the statement states in words, from the lines above and below the rows and from summary rows. */
function statedBalances(
  table: Table,
  rows: ImportRow[],
  summaries: SummaryLine[],
  currency: string,
): { opening?: bigint; closing?: bigint } {
  if (rows.length === 0) return {};
  const first = Math.min(...rows.map((r) => r.line)) - 1;
  const last = Math.max(...rows.map((r) => r.line));
  const out = {
    ...findStatementSummary(table.slice(0, first), currency),
    ...(() => {
      const f = findStatementSummary(table.slice(last), currency);
      return f.closing === undefined ? {} : { closing: f.closing };
    })(),
  } as { opening?: bigint; closing?: bigint };
  for (const s of summaries) {
    if (s.balance === null) continue;
    if (/^opening|^balance (b\/f|brought)|^brought|^b\/f/.test(s.label) && out.opening === undefined)
      out.opening = s.balance;
    if (/^closing|^balance (c\/f|carried)|^carried|^c\/f/.test(s.label)) out.closing = s.balance;
  }
  return out;
}

interface Walk {
  match: number;
  total: number;
  /** Chronological indexes where the printed balance disagrees with the walk. */
  breaks: number[];
}

/** Follow the running balance down the rows in the given order and direction, counting where the print disagrees. */
function walk(rows: readonly ImportRow[], sign: 1n | -1n): Walk {
  let running: bigint | null = null;
  const w: Walk = { match: 0, total: 0, breaks: [] };
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] as ImportRow;
    if (running !== null) running += r.amountMinor;
    if (r.balanceMinor === null) continue;
    const printed = sign * r.balanceMinor;
    if (running !== null) {
      w.total++;
      if (running === printed) w.match++;
      else w.breaks.push(i);
    }
    running = printed;
  }
  return w;
}

interface Stated {
  opening?: bigint;
  closing?: bigint;
}

function reconcile(
  rows: ImportRow[],
  ctx: { currency: string; newestFirst: boolean; balanceSign: 1 | -1; stated: Stated },
): { reconciliation: Reconciliation; chronological: ImportRow[] } {
  const { currency } = ctx;
  const withBalance = rows.filter((r) => r.balanceMinor !== null).length;
  const asListed = ctx.newestFirst ? [...rows].reverse() : [...rows];
  if (withBalance === 0)
    return {
      reconciliation: { status: "unverified", reason: "no-balance-column", notes: [] },
      chronological: asListed,
    };

  // The reading the layout chose is tried first, then the others. The first reading under which every printed
  // balance follows wins; same-day rows are put in the order their balances show where that makes it add up.
  const readings: { newestFirst: boolean; sign: 1 | -1 }[] = [
    { newestFirst: ctx.newestFirst, sign: ctx.balanceSign },
    { newestFirst: ctx.newestFirst, sign: ctx.balanceSign === 1 ? -1 : 1 },
    { newestFirst: !ctx.newestFirst, sign: ctx.balanceSign },
    { newestFirst: !ctx.newestFirst, sign: ctx.balanceSign === 1 ? -1 : 1 },
  ];
  const notes: string[] = [];
  let best = readings[0] as (typeof readings)[number];
  let chrono = listed(rows, best.newestFirst);
  let bestWalk = walk(chrono, BigInt(best.sign) as 1n | -1n);
  let bestReordered = false;
  const share = (w: Walk) => (w.total === 0 ? -1 : w.match / w.total);
  for (const [idx, reading] of readings.entries()) {
    const sg = BigInt(reading.sign) as 1n | -1n;
    let list = listed(rows, reading.newestFirst);
    let w = walk(list, sg);
    let reordered = false;
    if (w.total > 0 && w.match < w.total) {
      const fixed = reorderWithinDays(list, sg);
      const w2 = fixed ? walk(fixed, sg) : null;
      // only when the new order makes every balance follow: a reorder that merely improves a broken statement could hide the break
      if (fixed && w2 && w2.match === w2.total) {
        list = fixed;
        w = w2;
        reordered = true;
      }
    }
    if (w.total > 0 && w.match === w.total) {
      best = reading;
      chrono = list;
      bestWalk = w;
      bestReordered = reordered;
      break;
    }
    if (idx > 0 && share(w) > share(bestWalk)) {
      best = reading;
      chrono = list;
      bestWalk = w;
      bestReordered = reordered;
    } else if (idx === 0) {
      chrono = list;
      bestWalk = w;
      bestReordered = reordered;
    }
  }
  if (bestReordered) notes.push("Some rows on the same day were put in the order their balances show.");
  const sign = BigInt(best.sign) as 1n | -1n;

  if (bestWalk.total === 0) {
    // one printed balance: an opening can be worked out but nothing checks it
    return {
      reconciliation: { status: "unverified", reason: "too-few-balances", notes },
      chronological: chrono,
    };
  }

  if (bestWalk.match < bestWalk.total) {
    const diagnoses = diagnoseBreak(chrono, { balanceSign: best.sign }, currency, bestWalk.breaks);
    const firstBreak = chrono[bestWalk.breaks[0] as number] as ImportRow;
    return {
      reconciliation: {
        status: "broken",
        checked: bestWalk.total,
        firstBreakLine: firstBreak.line,
        mismatches: bestWalk.breaks.length,
        diagnoses,
        newestFirst: best.newestFirst,
        balanceSign: best.sign,
      },
      chronological: chrono,
    };
  }

  // it adds up; derive the opening and closing, then hold them against what the statement says in words
  const firstWith = chrono.findIndex((r) => r.balanceMinor !== null);
  let lastWith = -1;
  for (let i = chrono.length - 1; i >= 0; i--)
    if (chrono[i]?.balanceMinor !== null) {
      lastWith = i;
      break;
    }
  let before = 0n;
  for (let i = 0; i <= firstWith; i++) before += (chrono[i] as ImportRow).amountMinor;
  const opening = sign * ((chrono[firstWith] as ImportRow).balanceMinor as bigint) - before;
  let after = 0n;
  for (let i = lastWith + 1; i < chrono.length; i++) after += (chrono[i] as ImportRow).amountMinor;
  const closing = sign * ((chrono[lastWith] as ImportRow).balanceMinor as bigint) + after;
  const earliest = chrono.map((r) => r.date).reduce((a, b) => (b < a ? b : a));

  const diagnoses: Diagnosis[] = [];
  const { stated } = ctx;
  if (stated.opening !== undefined && abs(stated.opening) !== abs(opening)) {
    const first = chrono[0] as ImportRow;
    const flipped = opening + 2n * (chrono[0] as ImportRow).amountMinor * (firstWith === 0 ? 1n : 0n);
    const maybeFirstRow = firstWith === 0 && abs(flipped) === abs(stated.opening);
    diagnoses.push(
      maybeFirstRow
        ? {
            kind: "sign-flipped",
            line: first.line,
            message: `The statement says it opened with ${fmt(stated.opening, currency)}, but the balances work out to ${fmt(opening, currency)}. The first row (${fmt(first.amountMinor, currency)}) may be the wrong way round.`,
            suggestion: { action: "flip-sign", line: first.line },
            confidence: 0.85,
          }
        : {
            kind: "opening-mismatch",
            line: first.line,
            message: `The statement says it opened with ${fmt(stated.opening, currency)}, but the balances work out to ${fmt(opening, currency)}. A row before the first one listed may be missing, or the first row may be wrong.`,
            confidence: 0.5,
          },
    );
  }
  if (stated.closing !== undefined && abs(stated.closing) !== abs(closing)) {
    const last = chrono[chrono.length - 1] as ImportRow;
    diagnoses.push({
      kind: "closing-mismatch",
      line: last.line,
      message: `The statement says it closed with ${fmt(stated.closing, currency)}, but the rows work out to ${fmt(closing, currency)}. A row at the end may be missing or wrong.`,
      confidence: 0.5,
    });
  }
  if (diagnoses.length > 0)
    return {
      reconciliation: {
        status: "broken",
        checked: bestWalk.total,
        firstBreakLine: (diagnoses[0] as Diagnosis).line ?? (chrono[0] as ImportRow).line,
        mismatches: diagnoses.length,
        diagnoses,
        newestFirst: best.newestFirst,
        balanceSign: best.sign,
      },
      chronological: chrono,
    };

  return {
    reconciliation: {
      status: "verified",
      checked: bestWalk.total,
      openingMinor: opening,
      openingDate: addDays(earliest, -1),
      closingMinor: closing,
      newestFirst: best.newestFirst,
      balanceSign: best.sign,
      notes,
    },
    chronological: chrono,
  };
}

const listed = (rows: readonly ImportRow[], newestFirst: boolean) =>
  newestFirst ? [...rows].reverse() : [...rows];

/**
 * Where a statement stops adding up and the most likely reason, best first. `chronological` is oldest first;
 * `sign` says how the printed balance relates to the app's (-1 when it shows money owed).
 */
export function diagnoseBreak(
  chronological: readonly ImportRow[],
  ctx: { balanceSign: 1 | -1 },
  currency = "INR",
  knownBreaks?: number[],
): Diagnosis[] {
  const sign = BigInt(ctx.balanceSign) as 1n | -1n;
  const rows = chronological;
  const breaks = knownBreaks ?? walk(rows, sign).breaks;
  if (breaks.length === 0) return [];
  const out: Diagnosis[] = [];

  // the whole statement reads better with every amount negated: debit and credit are swapped
  const negated = rows.map((r) => ({ ...r, amountMinor: -r.amountMinor }));
  const wn = walk(negated, sign);
  const wo = walk(rows, sign);
  if (wn.total > 0 && wn.match / wn.total >= 0.98 && wo.match / wo.total < 0.5)
    out.push({
      kind: "swapped-columns",
      line: null,
      message:
        "Money in and money out look swapped for the whole statement: every balance follows if the amounts are reversed.",
      suggestion: { action: "swap-debit-credit" },
      confidence: 0.9,
    });

  // the first break: where did the walk last agree, and what changed since
  const j = breaks[0] as number;
  let p = -1;
  for (let i = j - 1; i >= 0; i--)
    if ((rows[i] as ImportRow).balanceMinor !== null) {
      p = i;
      break;
    }
  const at = rows[j] as ImportRow;
  if (p < 0) return out;
  let expected = sign * ((rows[p] as ImportRow).balanceMinor as bigint);
  for (let q = p + 1; q <= j; q++) expected += (rows[q] as ImportRow).amountMinor;
  const actual = sign * (at.balanceMinor as bigint);
  const d = actual - expected;

  for (let q = j; q > p; q--) {
    const row = rows[q] as ImportRow;
    if (row.amountMinor !== 0n && -2n * row.amountMinor === d)
      out.push({
        kind: "sign-flipped",
        line: row.line,
        message: `Row ${row.line} (${row.description || "no description"}): ${fmt(row.amountMinor, currency)} looks like it is the wrong way round, money ${row.amountMinor < 0n ? "out" : "in"} should be money ${row.amountMinor < 0n ? "in" : "out"}.`,
        suggestion: { action: "flip-sign", line: row.line },
        confidence: 0.9,
      });
  }
  for (let q = j; q > p; q--) {
    const row = rows[q] as ImportRow;
    if (row.amountMinor !== 0n && -row.amountMinor === d) {
      const prev = rows[q - 1];
      const twin =
        !!prev &&
        prev.date === row.date &&
        prev.amountMinor === row.amountMinor &&
        prev.description === row.description;
      out.push({
        kind: "extra-row",
        line: row.line,
        message: twin
          ? `Row ${row.line} repeats the row above it, and the balance did not move twice. It looks like a duplicate.`
          : `Row ${row.line} (${row.description || "no description"}, ${fmt(row.amountMinor, currency)}) does not fit between the balances around it. It may not belong here.`,
        suggestion: { action: "skip-row", line: row.line },
        confidence: twin ? 0.88 : 0.5,
      });
    }
  }
  const next = rows[j + 1];
  if (
    next &&
    next.balanceMinor !== null &&
    sign * (at.balanceMinor as bigint) - sign * ((rows[p] as ImportRow).balanceMinor as bigint) ===
      next.amountMinor &&
    sign * next.balanceMinor - sign * (at.balanceMinor as bigint) === at.amountMinor
  )
    out.push({
      kind: "row-order",
      line: at.line,
      message: `Rows ${at.line} and ${next.line} are listed in a different order from their balances.`,
      suggestion: { action: "reorder-rows", lines: [at.line, next.line] },
      confidence: 0.8,
    });
  if (d !== 0n) {
    const before = rows[j - 1] as ImportRow | undefined;
    out.push({
      kind: "missing-row",
      line: at.line,
      message: `A transaction of ${fmt(d, currency)} (money ${d < 0n ? "out" : "in"}) seems to be missing before row ${at.line}: the balance moved by that much more than the amounts say.`,
      suggestion: { action: "insert-row", afterLine: before?.line ?? at.line, amountMinor: d },
      confidence: j - p === 1 ? 0.6 : 0.4,
    });
  }
  if (out.length === 0)
    out.push({
      kind: "unexplained",
      line: at.line,
      message: `The balance after row ${at.line} does not follow from the rows before it, and no single fix explains it.`,
      confidence: 0.2,
    });
  return out.sort((a, b) => b.confidence - a.confidence);
}

const POLARITY_MESSAGE =
  "The narrations say money came in where the statement shows it going out (and the other way round). Money in and money out may be swapped.";

/** True when the narrations (salary, refunds in; shopping, bills out) contradict the direction of the amounts. */
function polarityContradicts(rows: readonly ImportRow[]): boolean {
  let cues = 0;
  let agree = 0;
  for (const r of rows) {
    if (r.amountMinor === 0n) continue;
    const text = r.description.toLowerCase();
    const inflow = INFLOW_CUE.test(text);
    const outflow = !inflow && OUTFLOW_CUE.test(text);
    if (!inflow && !outflow) continue;
    cues++;
    if ((inflow && r.amountMinor > 0n) || (outflow && r.amountMinor < 0n)) agree++;
  }
  return cues >= 6 && agree / cues <= 0.15;
}

/**
 * A statement can add up perfectly and still have money in and money out the wrong way round, because the arithmetic
 * is the same read backwards. When almost every narration contradicts the direction, it is called broken.
 */
function checkPolarity(
  rec: Extract<Reconciliation, { status: "verified" }>,
  chrono: readonly ImportRow[],
): Reconciliation {
  if (!polarityContradicts(chrono)) return rec;
  return {
    status: "broken",
    checked: rec.checked,
    firstBreakLine: (chrono[0] as ImportRow).line,
    mismatches: 1,
    newestFirst: rec.newestFirst,
    balanceSign: rec.balanceSign,
    diagnoses: [
      {
        kind: "swapped-columns",
        line: null,
        message: POLARITY_MESSAGE,
        suggestion: { action: "swap-debit-credit" },
        confidence: 0.75,
      },
    ],
  };
}

/** Same-day groups put in an order the printed balances allow; null when nothing needs or admits reordering. */
function reorderWithinDays(chrono: ImportRow[], sign: 1n | -1n): ImportRow[] | null {
  const out: ImportRow[] = [];
  let changed = false;
  let i = 0;
  while (i < chrono.length) {
    let j = i;
    while (j + 1 < chrono.length && (chrono[j + 1] as ImportRow).date === (chrono[i] as ImportRow).date) j++;
    const group = chrono.slice(i, j + 1);
    const prevRow = out[out.length - 1];
    const startBal = prevRow && prevRow.balanceMinor !== null ? sign * prevRow.balanceMinor : null;
    // the first day has no earlier balance: any of its rows could come first, and chain() tries each
    const startKnown = prevRow === undefined || startBal !== null;
    if (group.length > 1 && group.length <= 8 && startKnown && group.every((r) => r.balanceMinor !== null)) {
      const ordered = chain(group, prevRow === undefined ? null : startBal, sign);
      if (ordered) {
        if (ordered.some((r, k) => r !== group[k])) changed = true;
        out.push(...ordered);
        i = j + 1;
        continue;
      }
    }
    out.push(...group);
    i = j + 1;
  }
  return changed ? out : null;
}

function chain(group: ImportRow[], start: bigint | null, sign: 1n | -1n): ImportRow[] | null {
  const used = new Array<boolean>(group.length).fill(false);
  const path: ImportRow[] = [];
  const go = (bal: bigint): boolean => {
    if (path.length === group.length) return true;
    for (let k = 0; k < group.length; k++) {
      if (used[k]) continue;
      const r = group[k] as ImportRow;
      if (bal + r.amountMinor !== sign * (r.balanceMinor as bigint)) continue;
      used[k] = true;
      path.push(r);
      if (go(sign * (r.balanceMinor as bigint))) return true;
      path.pop();
      used[k] = false;
    }
    return false;
  };
  if (start !== null) return go(start) ? path : null;
  // no earlier balance: try each row as the first, its starting balance being the printed one less its own amount
  for (const first of group) {
    used.fill(false);
    path.length = 0;
    if (go(sign * (first.balanceMinor as bigint) - first.amountMinor)) return path;
  }
  return null;
}

/** Another column that, taken as the balance, makes every row follow: the likely real balance column. */
function betterBalanceColumn(table: Table, layout: Layout, currency: string): number | null {
  const width = table.reduce((w, r) => Math.max(w, r.length), 0);
  const m = layout.mapping;
  const taken = new Set([m.date, m.description, m.amount, m.debit, m.credit, m.flag, m.balance, m.reference]);
  for (let c = 0; c < width; c++) {
    if (taken.has(c)) continue;
    const res = normalizeRows(table, layout.headerRow, { ...m, balance: c }, currency, {
      wrapContinuations: true,
    });
    const rows = res.rows.filter((r) => r.balanceMinor !== null);
    if (rows.length < 3) continue;
    for (const nf of [false, true]) {
      const w = walk(listed(res.rows, nf), BigInt(layout.balanceSign) as 1n | -1n);
      if (w.total >= 2 && w.match === w.total) return c;
    }
  }
  return null;
}

/** Identical rows on one day when nothing (no balance column) can say whether both are real. Informational only. */
function duplicateLooking(rows: readonly ImportRow[]): RowIssue[] {
  const out: RowIssue[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1] as ImportRow;
    const b = rows[i] as ImportRow;
    if (a.date === b.date && a.amountMinor === b.amountMinor && a.description === b.description)
      out.push({
        line: b.line,
        kind: "duplicate-looking",
        text: `Row ${b.line} is identical to the row above it. Two real purchases can look the same, and with no balance column this cannot be checked.`,
        options: [{ action: "skip-row" }],
        blocking: false,
      });
  }
  return out;
}

/** The choice the person made for one problem row. */
export type ChosenFix = { line: number } & (
  | { action: "skip-row" }
  | { action: "use-previous-date" }
  | { action: "use-next-date" }
  | { action: "merge-into-previous-narration" }
  | { action: "enter-value"; field: "date" | "amount" | "debit" | "credit"; value: string }
);

/** True when a fix of this kind is one the issue offered. */
export function offers(issue: RowIssue, action: Fix["action"]): boolean {
  return issue.options.some((o) => o.action === action);
}

/**
 * Apply the person's choices to a copy of the table and read it again with the same layout. The result is a full
 * analysis: the corrected rows, and any problems that remain.
 */
export function applyFixes(
  table: Table,
  analysis: Analysis,
  fixes: readonly ChosenFix[],
  currency = "INR",
): Analysis {
  const layout = analysis.layout;
  if (!layout) return analysis;
  return analyseWith(applyFixesToTable(table, layout.mapping, fixes), layout, currency);
}

/**
 * The person's choices applied to a copy of the table, nothing else. For screens that read the table themselves with
 * the column choices the person made (the Import page), where a full analysis is not wanted.
 */
export function applyFixesToTable(
  table: Table,
  m: Partial<ColumnMapping> & { date: number; description: number },
  fixes: readonly ChosenFix[],
): Table {
  const t: Table = table.map((r) => [...r]);
  const dateAt = (i: number) => readDateCell(t[i]?.[m.date], m.dateOrder ?? "dmy") !== null;
  for (const fix of [...fixes].sort((a, b) => a.line - b.line)) {
    const i = fix.line - 1;
    if (!t[i]) continue;
    if (fix.action === "skip-row") t[i] = [];
    else if (fix.action === "use-previous-date" || fix.action === "use-next-date") {
      const step = fix.action === "use-previous-date" ? -1 : 1;
      for (let k = i + step; k >= 0 && k < t.length; k += step)
        if (dateAt(k)) {
          (t[i] as (string | number | null | undefined)[])[m.date] = t[k]?.[m.date];
          break;
        }
    } else if (fix.action === "merge-into-previous-narration") {
      for (let k = i - 1; k >= 0; k--)
        if (dateAt(k)) {
          const prev = t[k] as (string | number | null | undefined)[];
          prev[m.description] = `${cellText(prev[m.description])} ${cellText(t[i]?.[m.description])}`.trim();
          t[i] = [];
          break;
        }
    } else {
      const col =
        fix.field === "date"
          ? m.date
          : fix.field === "amount"
            ? m.amount
            : fix.field === "debit"
              ? m.debit
              : m.credit;
      if (col !== undefined) (t[i] as (string | number | null | undefined)[])[col] = fix.value;
    }
  }
  return t;
}
