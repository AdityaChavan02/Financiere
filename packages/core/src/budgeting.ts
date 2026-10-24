/**
 * Budget maths beyond "spent versus limit": which category a payment counts against when categories
 * nest, how unused money rolls into the next month, and what is safe to spend per day.
 */

/**
 * Attribute spending to the nearest budgeted category: a payment in a sub-category counts against
 * its own budget if it has one, else its parent's, and so on up. Payments with no budgeted ancestor
 * land in `unbudgeted`. A parent's figure therefore excludes children that were given a budget of their own.
 */
export function attributeSpend(
  spentByCategory: ReadonlyMap<string | null, bigint>,
  parentOf: ReadonlyMap<string, string | null>,
  budgeted: ReadonlySet<string>,
): { byBudgetedCategory: Map<string, bigint>; unbudgeted: Map<string | null, bigint> } {
  const byBudgetedCategory = new Map<string, bigint>();
  const unbudgeted = new Map<string | null, bigint>();
  for (const id of budgeted) byBudgetedCategory.set(id, 0n);

  for (const [categoryId, amount] of spentByCategory) {
    if (categoryId === null) {
      unbudgeted.set(null, (unbudgeted.get(null) ?? 0n) + amount);
      continue;
    }
    let cursor: string | null | undefined = categoryId;
    let owner: string | null = null;
    const seen = new Set<string>(); // a corrupted parent loop must not hang a report
    while (cursor && !seen.has(cursor)) {
      if (budgeted.has(cursor)) {
        owner = cursor;
        break;
      }
      seen.add(cursor);
      cursor = parentOf.get(cursor);
    }
    if (owner) byBudgetedCategory.set(owner, (byBudgetedCategory.get(owner) ?? 0n) + amount);
    else unbudgeted.set(categoryId, (unbudgeted.get(categoryId) ?? 0n) + amount);
  }
  return { byBudgetedCategory, unbudgeted };
}

export interface MonthFigures {
  budgetMinor: bigint;
  spentMinor: bigint;
}

/**
 * What is carried into the month after the last one given. Unused money carries forward, overspending
 * does not become negative debt: the carry never drops below zero.
 */
export function carryForward(months: readonly MonthFigures[], startingCarryMinor = 0n): bigint {
  let carry = startingCarryMinor < 0n ? 0n : startingCarryMinor;
  for (const m of months) {
    const left = carry + m.budgetMinor - m.spentMinor;
    carry = left > 0n ? left : 0n;
  }
  return carry;
}

export interface BudgetLineInput {
  budgetMinor: bigint;
  rolledInMinor: bigint;
  spentMinor: bigint;
  /** Unpaid bills due this month that belong to this category. */
  billsReservedMinor: bigint;
  /** Spending as a fraction of what is available at which a warning shows (0.85 unless the household says otherwise). */
  warnRatio?: number;
}

export interface BudgetLineResult {
  /** What is available to spend in the month: budget + carried in. */
  availableMinor: bigint;
  /** What is left after spending. Negative when over. */
  remainingMinor: bigint;
  /** What is left after spending AND setting aside unpaid bills. */
  freeMinor: bigint;
  /** 0..n, spending as a fraction of what was available. */
  ratio: number;
  status: "ok" | "warning" | "over";
}

export function budgetLine(i: BudgetLineInput): BudgetLineResult {
  const available = i.budgetMinor + i.rolledInMinor;
  const remaining = available - i.spentMinor;
  const free = remaining - i.billsReservedMinor;
  const ratio =
    available === 0n ? (i.spentMinor > 0n ? 9.9999 : 0) : Number((i.spentMinor * 10000n) / available) / 10000;
  // "over" counts reserved bills too: money already spoken for cannot be spent again
  const status = remaining < 0n || free < 0n ? "over" : ratio >= (i.warnRatio ?? 0.85) ? "warning" : "ok";
  return { availableMinor: available, remainingMinor: remaining, freeMinor: free, ratio, status };
}

/** What can be spent per day for the rest of the month (today included). Zero or negative: nothing. */
export function suggestedDailyMinor(freeMinor: bigint, today: string, month: string): bigint | null {
  if (today.slice(0, 7) !== month) return null; // only meaningful for the month in progress
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const daysLeft = last - d + 1;
  if (freeMinor <= 0n) return 0n;
  return freeMinor / BigInt(daysLeft);
}

/** The month key before `month` (YYYY-MM). */
export function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function monthsBetween(from: string, toExclusive: string): string[] {
  const out: string[] = [];
  let cur = from;
  // bounded: 10 years of months is plenty and stops a bad input running forever
  for (let i = 0; i < 120 && cur < toExclusive; i++) {
    out.push(cur);
    const [y, m] = cur.split("-").map(Number) as [number, number];
    cur = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return out;
}
