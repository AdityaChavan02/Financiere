/**
 * Goal maths. A goal is "have this much set aside (by this date)". Several goals can sit on one account,
 * so the interesting question is how much of an account's balance backs each goal.
 *
 * All amounts are bigint minor units in the goal's currency.
 */

export interface BackingInput {
  /** What the account holds that goals may claim (its balance, or net contributions only). */
  baseMinor: bigint;
  /** This goal's fixed earmark on the account, or null when it claims "whatever is left". */
  mineMinor: bigint | null;
  /** Fixed earmarks other active goals hold on the same account. */
  othersFixedMinor: bigint;
  /** Other active goals on the same account that also claim "whatever is left"; the rest is shared equally with them. */
  unallocatedPeers?: number;
}

/**
 * How much of an account backs one goal.
 *  - an earmarked goal gets its earmark, scaled down pro rata when all earmarks together exceed the balance;
 *  - an unallocated goal gets the remainder after everyone else's earmarks, shared equally with the other unallocated goals
 *    on the account (so two goals never both claim the same rupee).
 */
export function backingShare({
  baseMinor,
  mineMinor,
  othersFixedMinor,
  unallocatedPeers = 0,
}: BackingInput): bigint {
  if (baseMinor <= 0n) return 0n;
  if (mineMinor !== null) {
    const total = othersFixedMinor + mineMinor;
    if (total > baseMinor && total > 0n) return (mineMinor * baseMinor) / total; // floor: never over-claims
    return mineMinor;
  }
  const rest = baseMinor - othersFixedMinor;
  return rest > 0n ? rest / BigInt(1 + Math.max(0, unallocatedPeers)) : 0n;
}

export interface Progress {
  progressMinor: bigint;
  remainingMinor: bigint;
  /** 0..100. Only exactly 100 when the target is met; 99 is the most "almost there" can show. */
  percent: number;
}

export function goalProgress(targetMinor: bigint, backingMinor: bigint, consumedMinor: bigint): Progress {
  const progress = backingMinor + consumedMinor;
  const remaining = targetMinor - progress;
  const remainingMinor = remaining > 0n ? remaining : 0n;
  let percent: number;
  if (targetMinor <= 0n) percent = 0;
  else if (remainingMinor === 0n) percent = 100;
  else percent = Math.min(99, Math.max(0, Number((progress * 100n) / targetMinor)));
  return { progressMinor: progress, remainingMinor, percent };
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** What has to be set aside each 30 days to land on the target date. Null without a date. */
export function requiredMonthlyMinor(
  remainingMinor: bigint,
  targetDate: string | null,
  today: string,
): bigint | null {
  if (!targetDate) return null;
  const days = daysBetween(today, targetDate);
  if (days <= 0) return remainingMinor; // due now: all of it
  const months100 = BigInt(Math.max(1, Math.round((days * 100) / 30)));
  // remaining / (days/30), rounded up
  return (remainingMinor * 100n + months100 - 1n) / months100;
}

/** Average net inflow per month over the last 90 days (three months). */
export function paceMinor(netInflow90dMinor: bigint): bigint {
  const q = netInflow90dMinor / 3n;
  const r = netInflow90dMinor % 3n;
  // round half away from zero
  const twice = (r < 0n ? -r : r) * 2n;
  return twice >= 3n ? (netInflow90dMinor < 0n ? q - 1n : q + 1n) : q;
}

export type GoalStatus = "reached" | "no_target_date" | "on_track" | "behind" | "funded" | "depleted";

export function goalStatus(input: {
  kind: "one_off" | "maintained";
  remainingMinor: bigint;
  requiredMonthlyMinor: bigint | null;
  paceMinor: bigint;
  completed: boolean;
}): GoalStatus {
  if (input.kind === "maintained") return input.remainingMinor === 0n ? "funded" : "depleted";
  if (input.completed || input.remainingMinor === 0n) return "reached";
  if (input.requiredMonthlyMinor === null) return "no_target_date";
  return input.requiredMonthlyMinor <= input.paceMinor ? "on_track" : "behind";
}

/** Median of monthly expense totals (minor units, positive). Used for "N months of expenses" targets. */
export function medianMinor(values: readonly bigint[]): bigint {
  if (values.length === 0) return 0n;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] as bigint;
  return ((sorted[mid - 1] as bigint) + (sorted[mid] as bigint)) / 2n;
}

export const PLEDGE_DATE_TOLERANCE_DAYS = 5;

/** Does an incoming amount satisfy a pledge? Within 0.50 absolute (in major units) or 1% of the pledge. */
export function pledgeAmountMatches(pledgeMinor: bigint, actualMinor: bigint, exponent: number): boolean {
  const diff = pledgeMinor > actualMinor ? pledgeMinor - actualMinor : actualMinor - pledgeMinor;
  const half = 10n ** BigInt(Math.max(0, exponent - 1)) * 5n; // 0.50 in minor units
  if (exponent === 0) return diff === 0n;
  if (diff <= half) return true;
  return pledgeMinor > 0n && diff * 100n <= pledgeMinor;
}
