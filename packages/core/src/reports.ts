/**
 * Reporting maths over plain arrays. The API fetches rows; these functions turn them into the
 * numbers the dashboard shows. Everything is integer minor units in a single currency per call.
 */
import { type IsoDate, monthOf } from "./dates.js";

export interface TxFact {
  date: IsoDate;
  amountMinor: bigint;
  categoryId: string | null;
  /** True when the row is one leg of a transfer between the household's own accounts. */
  isTransfer: boolean;
}

export interface MonthFlow {
  month: string;
  incomeMinor: bigint;
  expenseMinor: bigint;
  netMinor: bigint;
}

/** Income, expense (as a positive number) and net per month, transfers excluded. Months with no data are included. */
export function monthlyFlow(facts: readonly TxFact[], months: readonly string[]): MonthFlow[] {
  const map = new Map<string, MonthFlow>(
    months.map((m) => [m, { month: m, incomeMinor: 0n, expenseMinor: 0n, netMinor: 0n }]),
  );
  for (const f of facts) {
    if (f.isTransfer) continue;
    const row = map.get(monthOf(f.date));
    if (!row) continue;
    if (f.amountMinor >= 0n) row.incomeMinor += f.amountMinor;
    else row.expenseMinor += -f.amountMinor;
  }
  for (const r of map.values()) r.netMinor = r.incomeMinor - r.expenseMinor;
  return months.map((m) => map.get(m) as MonthFlow);
}

export interface CategoryTotal {
  categoryId: string | null;
  totalMinor: bigint;
  count: number;
}

/** Spending (outflows, as positive totals) by category, largest first, transfers excluded. */
export function spendingByCategory(facts: readonly TxFact[]): CategoryTotal[] {
  const map = new Map<string, CategoryTotal>();
  for (const f of facts) {
    if (f.isTransfer || f.amountMinor >= 0n) continue;
    const key = f.categoryId ?? "__uncategorised__";
    const cur = map.get(key) ?? { categoryId: f.categoryId, totalMinor: 0n, count: 0 };
    cur.totalMinor += -f.amountMinor;
    cur.count += 1;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) =>
    a.totalMinor === b.totalMinor ? 0 : a.totalMinor > b.totalMinor ? -1 : 1,
  );
}

export interface BudgetLine {
  categoryId: string;
  budgetMinor: bigint;
  spentMinor: bigint;
  remainingMinor: bigint;
  /** 0..n (can exceed 1 when over budget). Computed with integers and rounded to 4 decimals. */
  ratio: number;
  status: "ok" | "warning" | "over";
}

export function budgetStatus(
  budgets: readonly { categoryId: string; amountMinor: bigint }[],
  spent: readonly CategoryTotal[],
): BudgetLine[] {
  const spentBy = new Map(spent.map((s) => [s.categoryId, s.totalMinor]));
  return budgets.map((b) => {
    const spentMinor = spentBy.get(b.categoryId) ?? 0n;
    const ratio =
      b.amountMinor === 0n
        ? spentMinor > 0n
          ? 9.9999
          : 0
        : Number((spentMinor * 10000n) / b.amountMinor) / 10000;
    return {
      categoryId: b.categoryId,
      budgetMinor: b.amountMinor,
      spentMinor,
      remainingMinor: b.amountMinor - spentMinor,
      ratio,
      status: ratio > 1 ? "over" : ratio >= 0.85 ? "warning" : "ok",
    };
  });
}

export interface NetWorthPoint {
  date: IsoDate;
  assetsMinor: bigint;
  liabilitiesMinor: bigint;
  netMinor: bigint;
}

/**
 * Combine per-account balances. The sign decides, not the kind of account: money owed is stored negative
 * (a loan, a card's outstanding, an overdraft) and is a liability; a positive balance is an asset, including a
 * credit card paid more than was spent (the bank owes that money back). `isLiability` is kept for callers.
 */
export function netWorth(
  balances: readonly { balanceMinor: bigint; isLiability: boolean }[],
): Omit<NetWorthPoint, "date"> {
  let assets = 0n;
  let liabilities = 0n;
  for (const b of balances) {
    if (b.balanceMinor >= 0n) assets += b.balanceMinor;
    else liabilities += -b.balanceMinor;
  }
  return { assetsMinor: assets, liabilitiesMinor: liabilities, netMinor: assets - liabilities };
}
