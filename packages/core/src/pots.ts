/**
 * Pots: a goal divided into smaller targets with their own dates (a "wedding" goal split into venue, jewellery,
 * travel). Pure functions: the status of a pot from what is in it, when it is due and how fast it has been fed.
 */
export type PotState = "done" | "on_track" | "behind" | "overdue" | "no_date" | "not_started";

export interface PotInput {
  targetMinor: bigint;
  savedMinor: bigint;
  /** ISO date or null */
  targetDate: string | null;
  /** money added in the last 90 days, net of withdrawals */
  addedLast90Minor: bigint;
}

export interface PotStatus {
  state: PotState;
  remainingMinor: bigint;
  /** 0-100, capped */
  percent: number;
  daysLeft: number | null;
  /** what has to go in each month from now to finish on time (rounded up); null without a date */
  neededPerMonthMinor: bigint | null;
  /** what has actually been going in each month lately */
  pacePerMonthMinor: bigint;
  /** needed less pace, never negative: how much more each month this pot is asking for */
  extraPerMonthMinor: bigint;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function potStatus(p: PotInput, today: string): PotStatus {
  const remaining = p.targetMinor > p.savedMinor ? p.targetMinor - p.savedMinor : 0n;
  const percent = p.targetMinor > 0n ? Math.min(100, Number((p.savedMinor * 1000n) / p.targetMinor) / 10) : 0;
  const pace = p.addedLast90Minor > 0n ? p.addedLast90Minor / 3n : 0n;
  if (remaining === 0n)
    return {
      state: "done",
      remainingMinor: 0n,
      percent: 100,
      daysLeft: null,
      neededPerMonthMinor: 0n,
      pacePerMonthMinor: pace,
      extraPerMonthMinor: 0n,
    };
  if (!p.targetDate) {
    return {
      state: p.savedMinor === 0n && pace === 0n ? "not_started" : "no_date",
      remainingMinor: remaining,
      percent,
      daysLeft: null,
      neededPerMonthMinor: null,
      pacePerMonthMinor: pace,
      extraPerMonthMinor: 0n,
    };
  }
  const daysLeft = daysBetween(today, p.targetDate);
  if (daysLeft <= 0) {
    return {
      state: "overdue",
      remainingMinor: remaining,
      percent,
      daysLeft,
      neededPerMonthMinor: remaining,
      pacePerMonthMinor: pace,
      extraPerMonthMinor: remaining,
    };
  }
  // months are thirty days here: simple, steady, and easy to explain
  const months = BigInt(Math.max(1, Math.ceil(daysLeft / 30)));
  const needed = (remaining + months - 1n) / months;
  const extra = needed > pace ? needed - pace : 0n;
  return {
    state: extra === 0n ? "on_track" : "behind",
    remainingMinor: remaining,
    percent,
    daysLeft,
    neededPerMonthMinor: needed,
    pacePerMonthMinor: pace,
    extraPerMonthMinor: extra,
  };
}

/** Pots ranked by how much more effort they need: overdue first, then the largest monthly gap. */
export function rankByEffort<T extends { status: PotStatus }>(pots: T[]): T[] {
  const weight: Record<PotState, number> = {
    overdue: 0,
    behind: 1,
    not_started: 2,
    no_date: 3,
    on_track: 4,
    done: 5,
  };
  return [...pots].sort(
    (a, b) =>
      weight[a.status.state] - weight[b.status.state] ||
      Number(b.status.extraPerMonthMinor - a.status.extraPerMonthMinor),
  );
}
