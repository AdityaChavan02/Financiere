/**
 * Several statements at once, for the setup screen. Pure functions over what the server's intake returned (the cell
 * table of each file): the layout, the rows and the proof are all worked out here with the same core functions the
 * server runs again on commit, so the screen and the server cannot disagree about a statement.
 */
import {
  accountEnding,
  type Analysis,
  analyzeStatement,
  applyFixes,
  type ChosenFix,
  continuityMessage,
  type DetailField,
  detectBankAndType,
  extractStatementDetails,
  gateStatement,
  groupStatements,
  type ImportRow,
  type KnownAccount,
  type Proof,
  type StatementSpan,
  statementContinuity,
  type Table,
} from "@financer/core";

export interface IntakeResult {
  id: string;
  filename: string;
  ok: boolean;
  error?: string;
  table?: Table;
  truncated?: boolean;
}

export interface StatementEntry {
  id: string;
  filename: string;
  truncated: boolean;
  table: Table;
  base: Analysis;
  fixes: ChosenFix[];
  /** the bank and kind of account the statement says it is, or what the person chose when it does not say */
  bank: string;
  accountType: string;
  ending: string | null;
  /** everything the bank printed above the table; personal data, kept in memory only until it is sent to the server */
  details: Partial<Record<DetailField, string>>;
  /** the person took this statement out of the import */
  left: boolean;
}

export type FileState = "verified" | "unverified" | "broken" | "needs-look" | "unreadable";

export interface StatementView {
  entry: StatementEntry;
  analysis: Analysis;
  proof: Proof | null;
  state: FileState;
  /** one plain sentence saying what the state means for this file */
  note: string;
  rows: ImportRow[];
  periodFrom: string | null;
  periodTo: string | null;
}

let counter = 0;

/** A statement entry from one intake result, or null (with the reason) when the file is not a readable statement. */
export function buildEntry(
  r: IntakeResult,
  currency: string,
): { entry: StatementEntry } | { error: string; filename: string } {
  if (!r.ok || !r.table) return { error: r.error ?? "That file could not be read", filename: r.filename };
  const base = analyzeStatement(r.table, { currency });
  if (!base.layout) return { error: "This does not look like a bank statement", filename: r.filename };
  const header = base.layout.headerRow;
  const { bank, accountType } = detectBankAndType(r.table.slice(0, header));
  const d = extractStatementDetails(r.table, header);
  counter += 1;
  return {
    entry: {
      id: `s${counter}`,
      filename: r.filename,
      truncated: r.truncated ?? false,
      table: r.table,
      base,
      fixes: [],
      bank,
      accountType,
      ending: accountEnding(d.fields.accountNumber),
      details: d.fields,
      left: false,
    },
  };
}

export function viewOf(entry: StatementEntry, currency: string): StatementView {
  const analysis = entry.fixes.length > 0 ? applyFixes(entry.table, entry.base, entry.fixes, currency) : entry.base;
  const rows = analysis.rows;
  const proof = rows.length > 0 ? gateStatement(rows, {}, currency) : null;
  const dates = rows.map((r) => r.date).sort();
  const blocking = analysis.issues.some((i) => i.blocking);
  let state: FileState;
  let note: string;
  if (rows.length === 0) {
    state = "unreadable";
    note = "No transactions could be read from this file.";
  } else if (blocking) {
    state = "needs-look";
    note = "A few rows need a look before this statement can be added.";
  } else if (proof?.status === "broken") {
    state = "broken";
    note = `${proof.message} It will be left out of setup; you can repair it from Import afterwards.`;
  } else if (proof?.status === "unverified") {
    state = "unverified";
    note = "This file has no running balance, so it cannot be checked. It is added and marked unverified.";
  } else {
    state = "verified";
    note = "Every balance in this statement adds up.";
  }
  return {
    entry,
    analysis,
    proof,
    state,
    note,
    rows,
    periodFrom: dates[0] ?? null,
    periodTo: dates[dates.length - 1] ?? null,
  };
}

/** A statement can be written when it is readable, adds up (or cannot be checked) and the person has not left it out. */
export const importable = (v: StatementView): boolean =>
  !v.entry.left && (v.state === "verified" || v.state === "unverified");

export interface AccountPlan {
  key: string;
  bank: string;
  accountType: string;
  ending: string | null;
  /** an account already in the household that these statements belong to, or null for a new account */
  existingAccountId: string | null;
  needsCheck: boolean;
  reason: string | null;
  views: StatementView[];
  transactions: number;
  periodFrom: string | null;
  periodTo: string | null;
  /** the balance before the first transaction and after the last, when the statements prove them */
  openingMinor: bigint | null;
  closingMinor: bigint | null;
  /** plain sentences about gaps and overlaps between this account's statements */
  continuityNotes: string[];
  /** the statements that will actually be written */
  importableCount: number;
}

export function planAccounts(
  views: readonly StatementView[],
  known: readonly KnownAccount[],
  currency: string,
): AccountPlan[] {
  const live = views.filter((v) => !v.entry.left);
  const groups = groupStatements(
    live.map((v) => ({ id: v.entry.id, bank: v.entry.bank, accountType: v.entry.accountType, ending: v.entry.ending })),
    known,
  );
  const byId = new Map(live.map((v) => [v.entry.id, v]));
  return groups.map((g) => {
    const vs = g.statementIds.map((id) => byId.get(id) as StatementView);
    const ok = vs.filter(importable);
    const spans: StatementSpan[] = ok.map((v) => ({
      id: v.entry.id,
      filename: v.entry.filename,
      periodFrom: v.periodFrom,
      periodTo: v.periodTo,
      verification: v.proof?.status === "verified" ? "verified" : "unverified",
      openingMinor: v.proof?.status === "verified" ? v.proof.openingMinor : null,
      closingMinor: v.proof?.status === "verified" ? v.proof.closingMinor : null,
    }));
    const chain = statementContinuity(spans);
    const sorted = [...ok].sort((a, b) => ((a.periodFrom ?? "") < (b.periodFrom ?? "") ? -1 : 1));
    const first = sorted[0]?.proof;
    const last = sorted[sorted.length - 1]?.proof;
    const from = sorted.map((v) => v.periodFrom).filter((d): d is string => d !== null).sort()[0] ?? null;
    const to = sorted.map((v) => v.periodTo).filter((d): d is string => d !== null).sort().pop() ?? null;
    return {
      key: g.key,
      bank: g.bank,
      accountType: g.accountType,
      ending: g.ending,
      existingAccountId: g.existingAccountId,
      needsCheck: g.needsCheck,
      reason: g.reason,
      views: vs,
      transactions: ok.reduce((n, v) => n + v.rows.length, 0),
      periodFrom: from,
      periodTo: to,
      openingMinor: first?.status === "verified" ? first.openingMinor : null,
      closingMinor: last?.status === "verified" ? last.closingMinor : null,
      continuityNotes: chain.links.map((l) => continuityMessage(l, currency)).filter((m): m is string => m !== null),
      importableCount: ok.length,
    };
  });
}
