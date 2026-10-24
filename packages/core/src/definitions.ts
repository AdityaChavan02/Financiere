/**
 * The one set of meanings for the numbers a household reads: income, spent, kept, saving rate, and which months
 * count as "usual". Every screen, report, insight and assistant answer takes these from here, so the same word
 * never means two things.
 *
 * - Income: money that came in and is not an undoing of something spent. A credit in an expense category is a
 *   refund or reimbursement and reduces what was spent; a credit in a transfer category is the household's own money
 *   moving and is ignored; a credit with no category yet is counted as income (it cannot be known otherwise) and
 *   shows up in the uncategorised count until it is sorted.
 * - Spent: money that went out, less refunds in the same expense categories. Money put into investments is spent for
 *   a budget but is saved, not lost, so "kept" adds it back.
 * - Kept: income less spending, with money put into investments counted as kept.
 * - Saving rate: kept as a share of income, only when there is income to speak of.
 * - A completed month is a whole month that has passed and in which the household's data was there for all of it.
 */

import { addDays, daysInMonth, type IsoDate, toIso } from "./dates.js";

export interface FlowTotals {
  incomeMinor: bigint;
  /** Money out less refunds, including what went into investments and loan payments. */
  spentMinor: bigint;
  investedMinor: bigint;
  loansMinor?: bigint;
}

/** What the household kept: income less spending, with investing counted as kept. */
export function keptMinor(f: Pick<FlowTotals, "incomeMinor" | "spentMinor" | "investedMinor">): bigint {
  return f.incomeMinor - (f.spentMinor - f.investedMinor);
}

/** Kept as a whole-number percentage of income, or null when nothing came in. Rounded toward zero. */
export function savingRatePct(
  f: Pick<FlowTotals, "incomeMinor" | "spentMinor" | "investedMinor">,
): number | null {
  if (f.incomeMinor <= 0n) return null;
  return Number((keptMinor(f) * 100n) / f.incomeMinor);
}

/** A month "YYYY-MM" that is wholly in the past on `today` (an ISO date). */
export function isPastMonth(month: string, today: string): boolean {
  return month < today.slice(0, 7);
}

/**
 * The months a comparison may use as "usual": whole months before this one, within the last `window` months, and not
 * the month the household's data starts in unless it starts in the first days of it (a half month is not a month).
 * `firstDataOn` is the date of the household's earliest transaction, or null when there is none.
 */
export function completedMonths(
  today: string,
  window: number,
  firstDataOn: string | null,
  firstMonthGraceDays = 3,
): string[] {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = window; i >= 1; i--) {
    const idx = y * 12 + (m - 1) - i;
    out.push(`${String(Math.floor(idx / 12)).padStart(4, "0")}-${String((idx % 12) + 1).padStart(2, "0")}`);
  }
  if (!firstDataOn) return [];
  const firstMonth = firstDataOn.slice(0, 7);
  const startsEarly = Number(firstDataOn.slice(8, 10)) <= firstMonthGraceDays;
  return out.filter((mo) => mo > firstMonth || (mo === firstMonth && startsEarly));
}

/** The middle value of the figures, or null when there are fewer than `min`. A single odd month cannot move it far. */
export function usualOf(values: readonly bigint[], min: number): bigint | null {
  if (values.length < min || values.length === 0) return null;
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as bigint) : ((s[mid - 1] as bigint) + (s[mid] as bigint)) / 2n;
}

/**
 * The next date a repeating reminder falls on, strictly after both its current date and today, kept to the day it
 * was set for: a reminder for the 31st is the 28th in February and the 31st again in March, not the 28th forever,
 * and one left undone for months lands on its next real date instead of crawling forward one period at a time.
 */
export function nextRepeatDate(
  due: string,
  repeat: "weekly" | "monthly" | "yearly",
  anchorDay: number,
  today: string,
): string {
  const [y0, m0] = due.split("-").map(Number) as [number, number];
  const step = (n: number): string => {
    if (repeat === "weekly") return addDays(due as IsoDate, 7 * n);
    const monthsPer = repeat === "monthly" ? 1 : 12;
    const idx = y0 * 12 + (m0 - 1) + n * monthsPer;
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    return toIso(y, m, Math.min(anchorDay, daysInMonth(y, m))) as string;
  };
  let n = 1;
  while (step(n) <= today || step(n) <= due) n++;
  return step(n);
}
