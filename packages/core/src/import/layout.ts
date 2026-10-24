/**
 * Working out a statement's layout from the DATA, not from bank names or English header words.
 *
 * The idea: a statement is a running ledger. The balance column is the one whose changes equal the movements
 * the other numeric columns describe, in either row order. So the search is arithmetic: for every numeric column
 * taken as the balance, and every way the remaining columns could describe the movements (one signed column, a debit
 * and a credit column, an amount plus a Dr/Cr flag), count how many rows follow from the row before. The reading that
 * fits wins; header words are used only to settle ties and to say which of two columns is the debit.
 *
 * What arithmetic cannot tell is whether a balance is money held or money owed (a card). That is settled by what
 * the caller knows (account kind), by how the amounts are written (Dr/Cr tags), by the header words, and finally by
 * what the narrations say (salary coming in, a restaurant going out). When none of those speak, the reading is
 * "assumed-bank" and the caller is told so.
 */
import { parseDate } from "../dates.js";
import type { Cell, ColumnMapping, Table } from "../importing.js";
import { normalizeText } from "../rules.js";
import {
  balanceValue,
  cellText,
  detectDateOrder,
  findHeaderRow,
  flagSets,
  HEADER_WORDS,
  INFLOW_CUE,
  isBlankAmount,
  OUTFLOW_CUE,
  type ParsedAmount,
  parseAmountCell,
  readDateCell,
  signedValue,
  type TagMode,
  tagModeOf,
} from "./cells.js";

export interface LayoutOptions {
  currency?: string;
  /** What the person said the account is ("credit_card", "loan", "bank", ...): settles money held versus owed. */
  accountKind?: string;
  /** Force the header row (-1 for none) instead of finding it. */
  headerRow?: number;
}

export interface Layout {
  /** The header row, or -1 when the file has none. */
  headerRow: number;
  /** A complete mapping, ready for normalizeRows. */
  mapping: ColumnMapping;
  amountMode: "signed" | "split" | "flag";
  /** +1: the printed balance moves like the app's balance. -1: it shows money owed (a card or loan). */
  balanceSign: 1 | -1;
  newestFirst: boolean;
  /** The share of rows whose printed balance followed from the row before under this reading (0 with no balance column). */
  fit: number;
  /** What the reading rests on. */
  basis: "arithmetic" | "structure";
  /** Money held, money owed, or "assumed-bank" when nothing could settle it. */
  semantics: "bank" | "card" | "assumed-bank";
  notes: string[];
}

const MAX_SAMPLE = 600;
const MIN_FIT = 0.7;

type Parsed = (ParsedAmount | null | undefined)[];

interface Col {
  c: number;
  fill: number;
  numRate: number;
  parsed: Parsed;
  mode: TagMode;
  textLen: number;
  isDate: boolean;
  isCounter: boolean;
}

type Spec =
  | { kind: "signed"; a: number }
  | { kind: "split"; d: number; c: number }
  | { kind: "flag"; a: number; f: number };

interface Hypothesis {
  balance: number;
  spec: Spec;
  k: 1 | -1;
  newestFirst: boolean;
  match: number;
  total: number;
  fit: number;
}

const flagWord = (t: string) => normalizeText(t).replace(/\./g, "").trim();

const text = (t: Cell) => cellText(t);

export function inferLayout(table: Table, options: LayoutOptions = {}): Layout | null {
  const currency = options.currency ?? "INR";
  const width = table.reduce((w, r) => Math.max(w, r.length), 0);
  if (width < 2 || table.length < 1) return null;
  const notes: string[] = [];

  // ---- 1. the date column
  const dateHits = new Array<number>(width).fill(0);
  for (const row of table)
    for (let c = 0; c < width; c++) {
      const t = text(row[c]);
      if (t !== "" && (readOrder(t, "dmy") ?? readOrder(t, "mdy"))) dateHits[c] = (dateHits[c] ?? 0) + 1;
    }
  const headerGuess = options.headerRow ?? findHeaderRow(table);
  const best = Math.max(...dateHits);
  let dateCol = -1;
  // a column of written dates has them on a good share of the data rows; one stray date-looking number in a
  // reference column must not outvote a column of Excel day numbers
  const dataRows = table.filter((row) => row.filter((x) => text(x) !== "").length >= 3).length;
  if (best >= 1 && (dataRows <= 3 || best >= Math.max(2, dataRows * 0.3))) {
    const near = dateHits.map((h, c) => ({ h, c })).filter((x) => x.h >= best * 0.9);
    const label = (c: number) =>
      headerGuess !== null && headerGuess >= 0 ? normalizeText(text(table[headerGuess]?.[c])) : "";
    near.sort((x, y) => {
      const sx = /value/.test(label(x.c)) ? 1 : 0;
      const sy = /value/.test(label(y.c)) ? 1 : 0;
      return sx - sy || x.c - y.c;
    });
    dateCol = near[0]?.c ?? -1;
  }
  if (dateCol < 0) {
    const label = (c: number) =>
      headerGuess !== null && headerGuess >= 0 ? normalizeText(text(table[headerGuess]?.[c])) : "";
    dateCol = serialDateColumn(table, width, (headerGuess ?? -1) + 1, (c) =>
      HEADER_WORDS.date.some((re) => re.test(label(c))),
    );
  }
  if (dateCol < 0) return null;

  const dated: number[] = [];
  for (let i = 0; i < table.length; i++)
    if (readDateCell(table[i]?.[dateCol], "dmy") ?? readDateCell(table[i]?.[dateCol], "mdy")) dated.push(i);
  const firstData = dated[0] as number;
  const lastData = dated[dated.length - 1] as number;
  // day first unless the file proves month first; used to judge which way round the rows run
  const dateOrder = detectDateOrder(table.slice(firstData), dateCol) === "mdy" ? "mdy" : "dmy";

  // ---- 2. the header row
  let headerRow: number;
  if (options.headerRow !== undefined) headerRow = options.headerRow;
  else if (headerGuess !== null && headerGuess < firstData) headerRow = headerGuess;
  else {
    headerRow = -1;
    for (let i = firstData - 1; i >= Math.max(0, firstData - 3); i--) {
      const cells = (table[i] ?? []).map(text).filter((t) => t !== "");
      if (
        cells.length >= 2 &&
        cells.every((t) => parseAmountCell(t, currency) === null && !readOrder(t, "dmy"))
      ) {
        headerRow = i;
        break;
      }
    }
  }
  const header = (c: number) => (headerRow >= 0 ? normalizeText(text(table[headerRow]?.[c])) : "");
  const headerMatches = (c: number, role: keyof typeof HEADER_WORDS) =>
    HEADER_WORDS[role].some((re) => re.test(header(c)));

  // ---- 3. the data rows we reason on, and what each column holds
  const sample = dated.slice(0, MAX_SAMPLE);
  const n = sample.length;
  const dateSerials = sample.map((i) => {
    const t = text(table[i]?.[dateCol]);
    return /^\d{5}$/.test(t) ? Number(t) : null;
  });
  const cols: Col[] = [];
  for (let c = 0; c < width; c++) {
    if (c === dateCol) continue;
    const parsed: Parsed = [];
    let nonEmpty = 0;
    let numeric = 0;
    let len = 0;
    let dateLike = 0;
    let nearDate = 0;
    for (const [k, i] of sample.entries()) {
      const cell = table[i]?.[c];
      const t = text(cell);
      if (isBlankAmount(t)) {
        parsed.push(undefined);
        continue;
      }
      nonEmpty++;
      len += t.length;
      if (readOrder(t, "dmy") ?? readOrder(t, "mdy")) dateLike++;
      // a second column of Excel day numbers that stays within days of the date column is a value date, not money
      const day = dateSerials[k];
      if (day !== null && day !== undefined && /^\d{5}$/.test(t) && Math.abs(Number(t) - day) <= 10)
        nearDate++;
      const p = parseAmountCell(cell, currency);
      if (p) numeric++;
      parsed.push(p);
    }
    const nums = parsed.filter((p): p is ParsedAmount => !!p);
    cols.push({
      c,
      fill: n ? nonEmpty / n : 0,
      numRate: nonEmpty ? numeric / nonEmpty : 0,
      parsed,
      mode: tagModeOf(nums),
      textLen: nonEmpty ? len / nonEmpty : 0,
      isDate: nonEmpty > 0 && (dateLike / nonEmpty >= 0.5 || nearDate / nonEmpty >= 0.9),
      isCounter: isCounterColumn(nums),
    });
  }
  const numericCols = cols
    .filter((x) => x.numRate >= 0.5 && x.fill > 0 && !x.isDate && !x.isCounter)
    .sort((a, b) => b.fill - a.fill)
    .slice(0, 9);
  const colOf = (c: number) => cols.find((x) => x.c === c) as Col;

  const signedOf = (x: Col) => x.parsed.map((p) => (p ? signedValue(p, x.mode) : null));
  const magOf = (x: Col) => x.parsed.map((p) => (p ? p.mag : null));
  const balOf = (x: Col) => x.parsed.map((p) => (p ? balanceValue(p) : null));

  // ---- 4. flag candidates: a short text column made of Dr/Cr style words
  const flagCols = cols.filter((x) => {
    if (x.numRate > 0.2 || x.fill < 0.8) return false;
    const words = sample.map((i) => flagWord(text(table[i]?.[x.c])));
    const sets = flagSets(words);
    const known = words.filter((w) => sets.out.has(w) || sets.in.has(w)).length;
    return known / n >= 0.9 && new Set(words).size <= 6;
  });

  // ---- 5. the arithmetic search
  const datesDescending = (() => {
    const first = readDateCell(table[firstData]?.[dateCol], dateOrder) ?? "";
    const last = readDateCell(table[lastData]?.[dateCol], dateOrder) ?? "";
    return first > last;
  })();
  const rowText = sample.map((i) =>
    normalizeText(text(table[i]?.[colDescription(cols, numericCols, flagCols, dateCol)])),
  );

  const specs: Spec[] = [];
  for (const a of numericCols) if (a.fill >= 0.5) specs.push({ kind: "signed", a: a.c });
  for (const d of numericCols)
    for (const c of numericCols) {
      if (d.c === c.c || d.c > c.c) continue; // left column first; the reverse reading is the same arithmetic negated
      let both = 0;
      let either = 0;
      for (let k = 0; k < n; k++) {
        const x = d.parsed[k];
        const y = c.parsed[k];
        if (x && y && x.mag !== 0n && y.mag !== 0n) both++;
        if (x || y) either++;
      }
      if (n && both / n <= 0.05 && either / n >= 0.6) specs.push({ kind: "split", d: d.c, c: c.c });
    }
  for (const a of numericCols)
    if (a.fill >= 0.5) for (const f of flagCols) specs.push({ kind: "flag", a: a.c, f: f.c });

  const movement = (spec: Spec): bigint[] | null => {
    if (spec.kind === "signed") return signedOf(colOf(spec.a)).map((v) => v ?? 0n);
    if (spec.kind === "split") {
      const d = magOf(colOf(spec.d));
      const c = magOf(colOf(spec.c));
      return d.map((v, k) => (c[k] ?? 0n) - (v ?? 0n));
    }
    const mag = magOf(colOf(spec.a));
    const words = sample.map((i) => flagWord(text(table[i]?.[spec.f])));
    const sets = flagSets(words);
    return words.map((w, k) => (sets.out.has(w) ? -(mag[k] ?? 0n) : (mag[k] ?? 0n)));
  };

  const days = sample.map((i) => readDateCell(table[i]?.[dateCol], dateOrder) ?? "");
  const hyps: Hypothesis[] = [];
  for (const b of numericCols) {
    const S = balOf(b);
    if (new Set(S.filter((v) => v !== null).map(String)).size < 2) continue;
    for (const spec of specs) {
      if (specUses(spec, b.c)) continue;
      const r = movement(spec);
      if (!r || r.filter((v) => v !== 0n).length < Math.max(1, n * 0.2)) continue;
      for (const newestFirst of [false, true])
        for (const k of [1, -1] as const) {
          const { match, total } = chainFit(S, r, k, newestFirst, days);
          if (total > 0) hyps.push({ balance: b.c, spec, k, newestFirst, match, total, fit: match / total });
        }
    }
  }

  // A column of Dr/Cr words, or a second amount column, says which way money went. Reading one amount column alone
  // can fit a statement whose markers or other column are damaged, and so hide the damage (a day's rows are judged
  // together, so a sparse credit column slips by); the fuller reading is kept when it nearly fits.
  for (let h = hyps.length - 1; h >= 0; h--) {
    const x = hyps[h] as Hypothesis;
    if (x.spec.kind !== "signed") continue;
    const a = x.spec.a;
    if (
      hyps.some(
        (y) =>
          y.balance === x.balance &&
          y.newestFirst === x.newestFirst &&
          y.fit >= 0.8 &&
          ((y.spec.kind === "flag" && y.spec.a === a) ||
            (y.spec.kind === "split" && (y.spec.d === a || y.spec.c === a))),
      )
    )
      hyps.splice(h, 1);
  }

  // ---- 6. choose
  const points = (h: Hypothesis) => {
    let p = headerMatches(h.balance, "balance") ? 2 : 0;
    const s = h.spec;
    if (s.kind === "split")
      p += (headerMatches(s.d, "debit") ? 1 : 0) + (headerMatches(s.c, "credit") ? 1 : 0);
    else if (s.kind === "signed") p += headerMatches(s.a, "amount") ? 1 : 0;
    return p;
  };
  const rank = (h: Hypothesis) => (h.spec.kind === "split" ? 2 : h.spec.kind === "flag" ? 1 : 0);
  hyps.sort(
    (x, y) =>
      y.fit - x.fit ||
      y.total - x.total ||
      points(y) - points(x) ||
      Number(y.newestFirst === datesDescending) - Number(x.newestFirst === datesDescending) ||
      rank(y) - rank(x) ||
      x.balance - y.balance,
  );
  const top = hyps[0];
  // a few damaged rows must not hide the layout, so a lower fit is trusted when nothing else comes close
  const rival = top
    ? hyps.find((h) => h.balance !== top.balance || JSON.stringify(h.spec) !== JSON.stringify(top.spec))
    : undefined;
  const accepted =
    top &&
    ((top.total >= 2 && top.fit >= MIN_FIT) ||
      (top.total === 1 && top.fit === 1 && n <= 3) ||
      (top.match >= 1 && top.fit >= 0.5 && (!rival || rival.fit <= top.fit - 0.15)))
      ? top
      : null;

  let spec: Spec;
  let balance: number | undefined;
  let k: 1 | -1 = 1;
  let newestFirst = datesDescending;
  let fit = 0;
  let basis: Layout["basis"] = "structure";
  if (accepted) {
    spec = accepted.spec;
    balance = accepted.balance;
    k = accepted.k;
    newestFirst = accepted.newestFirst;
    fit = accepted.fit;
    basis = "arithmetic";
  } else {
    const s = structureSpec(numericCols, flagCols, n, headerMatches, (c) => colOf(c).parsed);
    if (!s) return null;
    spec = s.spec;
    balance = s.balance;
    notes.push(
      balance === undefined
        ? "This statement has no balance column, so nothing can prove the rows add up."
        : "A balance column was found but its figures do not follow from the amounts.",
    );
  }

  // the credit column sits before the debit column and the headers say so: name them as they are
  if (spec.kind === "split" && headerMatches(spec.d, "credit") && headerMatches(spec.c, "debit")) {
    spec = { kind: "split", d: spec.c, c: spec.d };
    k = -k as 1 | -1;
  }

  // ---- 7. money held or money owed, and which way the amounts point
  const explicit =
    spec.kind === "flag" ||
    (spec.kind === "split" && headerMatches(spec.d, "debit") && headerMatches(spec.c, "credit")) ||
    (spec.kind === "signed" && colOf(spec.a).mode !== "plain");
  let invert = false;
  let balanceSign: 1 | -1 = 1;
  let semantics: Layout["semantics"] = "assumed-bank";
  if (accepted && explicit) {
    balanceSign = k;
    semantics = k === 1 ? "bank" : "card";
    const kind = (options.accountKind ?? "").toLowerCase();
    if (/card|loan|liab/.test(kind) && k === 1)
      notes.push("The balance moves like money held, but the account was said to be a card or loan.");
    if (kind && !/card|loan|liab/.test(kind) && k === -1)
      notes.push(
        "The balance moves opposite to the column names, which is how a card or loan statement looks.",
      );
  } else if (accepted) {
    const kind = (options.accountKind ?? "").toLowerCase();
    let liability: boolean | null = /card|loan|liab/.test(kind) ? true : kind ? false : null;
    if (liability === null) {
      const allHeader = Array.from({ length: width }, (_, c) => header(c)).join(" ");
      if (/outstanding|amount due|credit limit|total dues|statement balance|new balance|card/.test(allHeader))
        liability = true;
    }
    const r = movement(spec) ?? [];
    if (liability === null) {
      const asset = cueAgreement(rowText, r, k === -1);
      const owed = cueAgreement(rowText, r, k === 1);
      if (asset !== null && owed !== null && Math.abs(asset - owed) >= 0.4) {
        liability = owed > asset;
        notes.push("Which way money moves was judged from the narrations (salary in, shopping out).");
      }
    }
    const L = liability === true;
    invert = L ? k === 1 : k === -1;
    balanceSign = L ? -1 : 1;
    semantics = liability === null ? "assumed-bank" : L ? "card" : "bank";
    if (liability === null)
      notes.push(
        "It is not clear whether this is a bank account or a card, so it is read as a bank account.",
      );
  }

  // ---- 8. the remaining columns
  const used = new Set<number>([dateCol]);
  if (balance !== undefined) used.add(balance);
  if (spec.kind === "signed") used.add(spec.a);
  else if (spec.kind === "split") {
    used.add(spec.d);
    used.add(spec.c);
  } else {
    used.add(spec.a);
    used.add(spec.f);
  }
  const description = colDescription(cols, numericCols, flagCols, dateCol, used, headerMatches);
  used.add(description);
  const refCandidates = cols.filter((x) => !used.has(x.c) && !x.isDate && x.fill >= 0.3);
  const reference =
    refCandidates.find((x) => headerMatches(x.c, "reference"))?.c ??
    refCandidates.find((x) => x.numRate < 0.5 && x.textLen <= 30)?.c;

  const order = detectDateOrder(table.slice(firstData), dateCol);
  const mapping: ColumnMapping = { date: dateCol, description };
  if (reference !== undefined) mapping.reference = reference;
  if (spec.kind === "split") {
    mapping.debit = spec.d;
    mapping.credit = spec.c;
  } else {
    mapping.amount = spec.a;
    if (spec.kind === "flag") mapping.flag = spec.f;
  }
  if (balance !== undefined) mapping.balance = balance;
  if (order === "mdy") {
    mapping.dateOrder = "mdy";
    notes.push("The dates in this file are written month first, so they were read that way.");
  }
  if (invert) mapping.invertSign = true;

  return {
    headerRow,
    mapping,
    amountMode: spec.kind,
    balanceSign,
    newestFirst,
    fit,
    basis,
    semantics,
    notes,
  };
}

/** A written date. Deliberately not a spreadsheet day number: a five-digit amount is not a date. */
function readOrder(t: string, order: "dmy" | "mdy"): string | null {
  return parseDate(t, { order });
}

function specUses(spec: Spec, c: number): boolean {
  return spec.kind === "signed"
    ? spec.a === c
    : spec.kind === "split"
      ? spec.d === c || spec.c === c
      : spec.a === c;
}

/** A column that counts 1, 2, 3 ... (a serial number), which could otherwise pass for money. */
function isCounterColumn(nums: ParsedAmount[]): boolean {
  if (nums.length < 3) return false;
  let up = 0;
  let down = 0;
  for (let i = 1; i < nums.length; i++) {
    const a = nums[i - 1] as ParsedAmount;
    const b = nums[i] as ParsedAmount;
    if (a.mag % 100n !== 0n) continue;
    if (b.mag === a.mag + 100n) up++;
    if (b.mag === a.mag - 100n) down++;
  }
  return Math.max(up, down) / (nums.length - 1) >= 0.9; // counts up, or down in a newest-first file
}

/** A column of day numbers (Excel's way of storing a date), when no column holds written dates. */
function serialDateColumn(
  table: Table,
  width: number,
  from: number,
  headedAsDate: (c: number) => boolean,
): number {
  let bestCol = -1;
  let bestCount = 0;
  for (let c = 0; c < width; c++) {
    const vals: number[] = [];
    let nonEmpty = 0;
    for (const row of table.slice(from)) {
      if (row.filter((x) => text(x) !== "").length < 3) continue; // a wrapped line, a page mark or a footer
      const t = text(row[c]);
      if (t !== "") nonEmpty++;
      if (/^\d{5}(\.\d+)?$/.test(t)) vals.push(Number(t));
    }
    // a column called "Date" needs two day numbers; an unlabelled one needs three, or any five-digit amount column
    // of two rows would pass
    if (vals.length < (headedAsDate(c) ? 2 : 3) || vals.length < nonEmpty * 0.9) continue;
    if (vals.some((v) => v < 25569 || v > 73050)) continue;
    // dates run one way down the file; an opening-balance row or two may sit out of line, so a few exceptions pass
    let up = 0;
    let down = 0;
    for (let i = 1; i < vals.length; i++) {
      if ((vals[i] as number) >= (vals[i - 1] as number)) up++;
      if ((vals[i] as number) <= (vals[i - 1] as number)) down++;
    }
    const pairs = vals.length - 1;
    if (Math.max(up, down) >= pairs * 0.9 && (headedAsDate(c) || vals.length > bestCount)) {
      bestCol = c;
      bestCount = vals.length;
      if (headedAsDate(c)) break;
    }
  }
  return bestCol;
}

/**
 * How many days follow from the day before. Rows are taken a day at a time, because banks list rows of one day in
 * any order: the balance after a day must equal the balance before it plus that day's movements, and must be one of
 * the balances printed that day. Rows with no printed balance still move the running figure, and a day that
 * disagrees is counted once and the walk carries on from what the statement printed.
 */
function chainFit(
  S: (bigint | null)[],
  r: bigint[],
  k: 1 | -1,
  newestFirst: boolean,
  days: string[],
): { match: number; total: number } {
  const order = S.map((_, i) => i);
  if (newestFirst) order.reverse();
  const kk = BigInt(k);
  let running: bigint | null = null;
  let match = 0;
  let total = 0;
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && days[order[j + 1] as number] === days[order[i] as number]) j++;
    let sum = 0n;
    const printed: bigint[] = [];
    for (let q = i; q <= j; q++) {
      const idx = order[q] as number;
      sum += r[idx] as bigint;
      const s = S[idx] as bigint | null;
      if (s !== null) printed.push(s);
    }
    if (running !== null) running += kk * sum;
    if (printed.length > 0) {
      if (running !== null) {
        total++;
        if (printed.includes(running)) match++;
      }
      running = printed[printed.length - 1] as bigint;
    }
    i = j + 1;
  }
  return { match, total };
}

/** Share of narration cues that agree with the sign of the amount under one reading; null when too few cues. */
function cueAgreement(narrations: string[], raw: bigint[], flip: boolean): number | null {
  let cues = 0;
  let agree = 0;
  for (let i = 0; i < narrations.length; i++) {
    const t = narrations[i] ?? "";
    const a = (flip ? -1n : 1n) * (raw[i] ?? 0n);
    if (a === 0n) continue;
    const inflow = INFLOW_CUE.test(t);
    const outflow = !inflow && OUTFLOW_CUE.test(t);
    if (!inflow && !outflow) continue;
    cues++;
    if ((inflow && a > 0n) || (outflow && a < 0n)) agree++;
  }
  return cues >= 4 ? agree / cues : null;
}

/** The longest-text column that is not money, a date or a flag. */
function colDescription(
  cols: Col[],
  numeric: Col[],
  flags: Col[],
  dateCol: number,
  taken: Set<number> = new Set(),
  headerMatches?: (c: number, role: keyof typeof HEADER_WORDS) => boolean,
): number {
  const ok = cols.filter(
    (x) =>
      x.c !== dateCol &&
      !taken.has(x.c) &&
      !x.isDate &&
      !flags.some((f) => f.c === x.c) &&
      !(numeric.some((m) => m.c === x.c) && x.numRate >= 0.85) &&
      x.fill >= 0.3,
  );
  const named = headerMatches ? ok.find((x) => headerMatches(x.c, "description")) : undefined;
  if (named) return named.c;
  const longest = [...ok].sort((a, b) => b.textLen - a.textLen)[0];
  return longest?.c ?? cols.reduce((m, x) => Math.max(m, x.c), dateCol) + 1;
}

/** With no usable arithmetic: what the shape of the columns says, and which column (if any) looks like a balance. */
function structureSpec(
  numeric: Col[],
  flags: Col[],
  n: number,
  headerMatches: (c: number, role: keyof typeof HEADER_WORDS) => boolean,
  parsedOf: (c: number) => Parsed,
): { spec: Spec; balance?: number } | null {
  const balanceByWord = numeric.find((x) => headerMatches(x.c, "balance"));
  const rest = numeric.filter((x) => x.c !== balanceByWord?.c);
  const full = rest.filter((x) => x.fill >= 0.9).sort((x, y) => moneyScore(y) - moneyScore(x) || x.c - y.c);
  const flag = flags[0];
  if (flag && full.length >= 1) {
    const a = full.find((x) => headerMatches(x.c, "amount")) ?? full[0];
    if (a) return { spec: { kind: "flag", a: a.c, f: flag.c }, balance: balanceByWord?.c };
  }
  // two sparse columns that are never filled together: money out and money in
  let bestPair: { d: Col; c: Col; either: number } | null = null;
  for (const d of rest)
    for (const c of rest) {
      if (d.c >= c.c) continue;
      let both = 0;
      let either = 0;
      for (let k = 0; k < n; k++) {
        const x = d.parsed[k];
        const y = c.parsed[k];
        if (x && y && x.mag !== 0n && y.mag !== 0n) both++;
        if (x || y) either++;
      }
      if (both / n <= 0.05 && either / n >= 0.9 && (!bestPair || either > bestPair.either))
        bestPair = { d, c, either };
    }
  if (bestPair) {
    let { d, c } = bestPair;
    if (headerMatches(c.c, "debit") && headerMatches(d.c, "credit")) [d, c] = [c, d];
    const smooth = rest.filter((x) => x.c !== d.c && x.c !== c.c && x.fill >= 0.9);
    return {
      spec: { kind: "split", d: d.c, c: c.c },
      balance: balanceByWord?.c ?? smoothest(smooth, parsedOf),
    };
  }
  if (full.length === 1 && full[0])
    return { spec: { kind: "signed", a: full[0].c }, balance: balanceByWord?.c };
  if (full.length >= 2) {
    const byHeader = full.find((x) => headerMatches(x.c, "amount"));
    const balance = balanceByWord?.c ?? smoothest(full, parsedOf);
    const amount = byHeader ?? full.find((x) => x.c !== balance) ?? full[0];
    if (amount)
      return { spec: { kind: "signed", a: amount.c }, balance: balance === amount.c ? undefined : balance };
  }
  return null;
}

/** How much a column looks like money rather than an identifier: paise present, and not a long run of digits. */
function moneyScore(x: Col): number {
  const nums = x.parsed.filter((p): p is ParsedAmount => !!p);
  if (nums.length === 0) return 0;
  const paise = nums.filter((p) => p.mag % 100n !== 0n).length / nums.length;
  const idLike = nums.filter((p) => p.mag >= 100_000_000n).length / nums.length > 0.8;
  return (idLike ? -1 : 0) + paise;
}

/** Of several full columns, the one that changes least from row to row compared with its size: a running balance. */
function smoothest(cols: Col[], parsedOf: (c: number) => Parsed): number | undefined {
  let best: { c: number; ratio: number } | undefined;
  for (const x of cols) {
    const v = parsedOf(x.c).map((p) => (p ? Number(balanceValue(p)) : null));
    let diffs = 0;
    let size = 0;
    let count = 0;
    for (let i = 1; i < v.length; i++) {
      const a = v[i - 1];
      const b = v[i];
      if (a === null || a === undefined || b === null || b === undefined) continue;
      diffs += Math.abs(b - a);
      size += Math.abs(b);
      count++;
    }
    if (!count || !size) continue;
    const ratio = diffs / size;
    if (!best || ratio < best.ratio) best = { c: x.c, ratio };
  }
  return best && best.ratio < 0.25 ? best.c : undefined;
}
