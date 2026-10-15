/**
 * Transfer detection: two transactions in different accounts that are really one movement of money
 * (a debit in one bank, the matching credit in another) should not be counted as spending and income.
 */
import { convertMinor } from "./fx.js";

export interface TransferLeg {
  id: string;
  accountId: string;
  currency: string;
  /** YYYY-MM-DD */
  date: string;
  /** Signed minor units: money out negative. */
  amountMinor: bigint;
}

export interface TransferCandidate {
  inflowId: string;
  outflowId: string;
  dateDiffDays: number;
  crossCurrency: boolean;
  /** For cross-currency pairs: how far the received amount is from the converted one, in basis points. */
  rateErrorBp: number;
}

export interface MatchOptions {
  /** Days apart a debit and its credit may post (banks settle on different days). */
  windowDays?: number;
  /** Rate to convert `from` into `to` on `date`, or null when none is known (cross-currency is then skipped). */
  rateFor?: (from: string, to: string, date: string) => bigint | null;
  /** Allowed deviation of the received amount from the converted one, in basis points (1000 = 10%). */
  toleranceBp?: number;
  /** "inflowId|outflowId" pairs a person said are not transfers. */
  rejected?: ReadonlySet<string>;
}

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export function pairKey(inflowId: string, outflowId: string): string {
  return `${inflowId}|${outflowId}`;
}

export function transferCandidates(
  legs: readonly TransferLeg[],
  opts: MatchOptions = {},
): TransferCandidate[] {
  const windowDays = opts.windowDays ?? 4;
  const tol = BigInt(opts.toleranceBp ?? 1000);
  const inflows = legs.filter((l) => l.amountMinor > 0n).sort((a, b) => a.date.localeCompare(b.date));
  const outflows = legs.filter((l) => l.amountMinor < 0n);
  const out: TransferCandidate[] = [];

  for (const o of outflows) {
    const oMs = ms(o.date);
    const outAbs = -o.amountMinor;
    for (const i of inflows) {
      const diff = Math.round(Math.abs(ms(i.date) - oMs) / DAY);
      if (diff > windowDays) continue;
      if (i.accountId === o.accountId) continue;
      if (opts.rejected?.has(pairKey(i.id, o.id))) continue;

      if (i.currency === o.currency) {
        if (i.amountMinor !== outAbs) continue;
        out.push({
          inflowId: i.id,
          outflowId: o.id,
          dateDiffDays: diff,
          crossCurrency: false,
          rateErrorBp: 0,
        });
        continue;
      }
      const rate = opts.rateFor?.(o.currency, i.currency, o.date);
      if (!rate) continue;
      const expected = convertMinor(outAbs, o.currency, i.currency, rate);
      if (expected <= 0n) continue;
      const gap = i.amountMinor > expected ? i.amountMinor - expected : expected - i.amountMinor;
      const errBp = (gap * 10000n) / expected;
      if (errBp > tol) continue;
      out.push({
        inflowId: i.id,
        outflowId: o.id,
        dateDiffDays: diff,
        crossCurrency: true,
        rateErrorBp: Number(errBp),
      });
    }
  }
  return out;
}

/**
 * Choose a set of non-overlapping pairs. Exact same-currency pairs beat converted ones, then the
 * closest dates, then the smallest rate error. Each transaction is used at most once.
 */
export function pickTransfers(candidates: readonly TransferCandidate[]): TransferCandidate[] {
  const sorted = [...candidates].sort(
    (a, b) =>
      Number(a.crossCurrency) - Number(b.crossCurrency) ||
      a.dateDiffDays - b.dateDiffDays ||
      a.rateErrorBp - b.rateErrorBp ||
      (a.inflowId + a.outflowId < b.inflowId + b.outflowId ? -1 : 1),
  );
  const used = new Set<string>();
  const picked: TransferCandidate[] = [];
  for (const c of sorted) {
    if (used.has(c.inflowId) || used.has(c.outflowId)) continue;
    used.add(c.inflowId);
    used.add(c.outflowId);
    picked.push(c);
  }
  return picked;
}

/**
 * Whether an exact candidate is unambiguous. Two equal debits and one credit, for example, is a guess:
 * the app can still pair them, but should leave the pair for a person to confirm.
 */
export function isAmbiguous(c: TransferCandidate, all: readonly TransferCandidate[]): boolean {
  return all.some(
    (x) =>
      x !== c &&
      !x.crossCurrency === !c.crossCurrency &&
      (x.inflowId === c.inflowId || x.outflowId === c.outflowId) &&
      x.dateDiffDays <= c.dateDiffDays,
  );
}

export type DestinationKind = "bank" | "cash" | "credit_card" | "loan" | "investment" | "crypto" | string;

/**
 * What kind of movement a transfer is, from the destination account. Paying a card or a loan is
 * different from moving money between your own bank accounts: loan and investment legs count in budgets
 * as the money genuinely leaves everyday spending.
 */
export function transferKindFor(
  destination: DestinationKind,
  source?: DestinationKind,
): "standard" | "cc_payment" | "loan_payment" | "investment_contribution" {
  if (destination === "loan") return "loan_payment";
  if (destination === "credit_card") return "cc_payment";
  if (destination === "investment" || destination === "crypto") {
    const fromInvesting = source === "investment" || source === "crypto";
    return fromInvesting ? "standard" : "investment_contribution";
  }
  if (destination === "other_liability") return "cc_payment";
  return "standard";
}
