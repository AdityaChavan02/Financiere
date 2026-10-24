/**
 * Repair by proof (plan v3, A1). A statement whose balances do not add up is never written. This module finds the
 * explanations that would make it add up, and proves each one: an explanation is offered only if the whole statement,
 * with that one change, passes the same gate that refuses the original. Nothing is applied on its own; the person
 * chooses, and can see every explanation the arithmetic allows.
 *
 * The explanations, most likely first:
 *   - a row repeats the row above it (same date, description and amount), so removing it is the fix
 *   - a row's amount has the wrong sign
 *   - a row's amount has its decimal point one or two places off
 *   - a row is missing before the break, and its amount is what the balances say it must be
 *   - some other amount is wrong (the balances say what it must be, but no simple cause is visible)
 *
 * The balances fix the amounts exactly: between two printed balances the rows must add up to their difference. So the
 * repaired amount is never a guess. What the balances cannot say is WHICH row is wrong when rows carry no balance of
 * their own, which is why every option is shown rather than one being picked.
 */
import { addDays, type IsoDate } from "../dates.js";
import type { ImportRow } from "../importing.js";
import { formatMoney, money } from "../money.js";
import { gateStatement } from "./gate.js";

export type RepairOp =
  | { kind: "set-amount"; line: number; amountMinor: bigint }
  | { kind: "drop-row"; line: number }
  | { kind: "insert-row"; afterLine: number; amountMinor: bigint; date: IsoDate };

export interface Repair {
  op: RepairOp;
  /** why this explanation, in one plain sentence for the person */
  message: string;
  /** the most likely cause, for ordering and for the screen */
  cause: "duplicate" | "sign" | "decimal" | "missing-row" | "amount";
}

export type RepairSearch = { status: "none" } | { status: "options"; options: Repair[] };

/** Apply one repair to a list of rows. Returns a new list; the input is not changed. */
export function applyRepair(rows: readonly ImportRow[], op: RepairOp): ImportRow[] {
  if (op.kind === "drop-row") return rows.filter((r) => r.line !== op.line);
  if (op.kind === "set-amount")
    return rows.map((r) => (r.line === op.line ? { ...r, amountMinor: op.amountMinor } : r));
  const at = rows.findIndex((r) => r.line === op.afterLine);
  if (at < 0) return [...rows];
  // a line number of its own, so later repairs never touch the inserted row by mistake
  const inserted: ImportRow = {
    line: Math.max(0, ...rows.map((r) => r.line)) + 1,
    date: op.date,
    description: "(missing row, worked out from the balances: name it before importing)",
    reference: "",
    amountMinor: op.amountMinor,
    balanceMinor: null,
  };
  return [...rows.slice(0, at + 1), inserted, ...rows.slice(at + 1)];
}

const CAUSE_ORDER: Repair["cause"][] = ["duplicate", "sign", "decimal", "missing-row", "amount"];

/**
 * Every proven explanation for the first break, ordered from the most likely cause. An empty list means no single
 * change the arithmetic allows explains the break, and nothing is offered.
 */
export function findRepair(rows: readonly ImportRow[], currency = "INR"): RepairSearch {
  const gate = gateStatement(rows, {}, currency);
  if (gate.status !== "broken" || gate.line === null) return { status: "none" };
  const k = rows.findIndex((r) => r.line === gate.line);
  if (k < 0) return { status: "none" };

  const show = (v: bigint) => formatMoney(money(v < 0n ? -v : v, currency));
  const sign = (v: bigint) => (v < 0n ? "out" : "in");
  const works = (next: ImportRow[]) => gateStatement(next, {}, currency).status === "verified";
  const options: Repair[] = [];

  // the printed balance before the break, and the rows between it and the break
  let p = k - 1;
  while (p >= 0 && rows[p]?.balanceMinor === null) p--;
  const prev = p >= 0 ? (rows[p] as ImportRow) : null;
  const here = rows[k] as ImportRow;
  if (prev === null || prev.balanceMinor === null || here.balanceMinor === null) return { status: "none" };

  // what the rows between the two printed balances must add up to
  let between = 0n;
  for (let j = p + 1; j <= k; j++) between += (rows[j] as ImportRow).amountMinor;
  const diff = here.balanceMinor - prev.balanceMinor - between;

  // 1. a repeat of the row above it
  for (let j = p + 1; j <= k; j++) {
    const r = rows[j] as ImportRow;
    const above = rows[j - 1];
    if (!above || r.date !== above.date || r.description !== above.description || r.amountMinor !== above.amountMinor)
      continue;
    const op = { kind: "drop-row" as const, line: r.line };
    if (works(applyRepair(rows, op)))
      options.push({
        op,
        cause: "duplicate",
        message: `Line ${r.line} looks like a repeat of the row above it. Removing it makes every row add up.`,
      });
  }

  // 2. an amount that is wrong: the balances say what it must be, and the most likely reason is shown
  if (diff !== 0n) {
    for (let j = p + 1; j <= k; j++) {
      const r = rows[j] as ImportRow;
      if (r.amountMinor === 0n) continue;
      const fixed = r.amountMinor + diff;
      if (fixed === 0n) continue; // a row zeroed out is not an explanation, whatever the balances say
      const op = { kind: "set-amount" as const, line: r.line, amountMinor: fixed };
      if (!works(applyRepair(rows, op))) continue;
      let cause: Repair["cause"] = "amount";
      let message = `Line ${r.line}'s amount does not match its balance. Changing it to ${show(fixed)} ${sign(fixed)} makes every row add up. The cause is not clear, so check the row.`;
      if (fixed === -r.amountMinor) {
        cause = "sign";
        message = `Line ${r.line}'s amount looks like it has the wrong sign. Changing it to ${show(fixed)} ${sign(fixed)} makes every row add up.`;
      } else if (fixed === r.amountMinor * 10n || fixed === r.amountMinor * 100n || r.amountMinor === fixed * 10n || r.amountMinor === fixed * 100n) {
        cause = "decimal";
        const places = fixed === r.amountMinor * 100n || r.amountMinor === fixed * 100n ? "two places" : "one place";
        message = `Line ${r.line}'s decimal point looks ${places} off. Changing it to ${show(fixed)} ${sign(fixed)} makes every row add up.`;
      }
      options.push({ op, cause, message });
    }
  }

  // 3. a row missing between the printed balances
  if (diff !== 0n) {
    const op = { kind: "insert-row" as const, afterLine: prev.line, amountMinor: diff, date: addDays(prev.date, 0) };
    if (works(applyRepair(rows, op)))
      options.push({
        op,
        cause: "missing-row",
        message: `A row seems to be missing after line ${prev.line}, worth ${show(diff)} ${sign(diff)}. Add it with its date and what it was for, and every row will add up.`,
      });
  }

  options.sort((a, b) => CAUSE_ORDER.indexOf(a.cause) - CAUSE_ORDER.indexOf(b.cause));
  return options.length ? { status: "options", options } : { status: "none" };
}
