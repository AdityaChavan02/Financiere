/**
 * The month's budget picture, computed once and shared: the budgets screen, the home overview and the assistant
 * all read this, so "over budget" can never mean different things on different screens.
 *
 * Spend is attributed up the category tree (a budget on "Food" holds what is spent under "Groceries"),
 * unused money rolls over where switched on, and bills still to pay are set aside against their category.
 */
import {
  attributeSpend,
  budgetLine,
  carryForward,
  type HouseholdSettings,
  medianMinor,
  monthsBetween,
  suggestedDailyMinor,
  todayIn,
} from "@financer/core";
import type pg from "pg";
import { refreshAnalyticsRollup } from "./flow-sql.js";

type Db = Pick<pg.Pool, "query">;

/** The person asking: whose visible accounts count, and the household's currency and rules. */
export interface BudgetViewer {
  householdId: string;
  userId: string;
  currency: string;
  settings: HouseholdSettings;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

async function categoryTree(db: Db, householdId: string) {
  const { rows } = await db.query<{ id: string; parent_id: string | null }>(
    "SELECT id, parent_id FROM categories WHERE household_id = $1",
    [householdId],
  );
  return new Map(rows.map((r) => [r.id, r.parent_id]));
}

/**
 * Net spend per (month, category) over a month range.
 *  - In a spending category, refunds reduce it and may take it below zero for the month (a refund of an earlier
 *    purchase); the budget it belongs to is clamped at zero only after the whole tree is added up, so a refund in
 *    one sub-category still reduces what its parent's budget shows as spent.
 *  - Income categories are not spending at all.
 *  - With no category, only money going out is spending: money coming in without a category is income (it is
 *    counted as received), so it must not cancel uncategorised spending.
 */
export async function spendByMonth(
  db: Db,
  householdId: string,
  viewerId: string,
  fromMonth: string,
  toMonth: string,
  /** rows dated after this day are not spent yet: they are left out (the current month counts up to today) */
  asOf: string | null = null,
) {
  await refreshAnalyticsRollup(db, householdId);
  const { rows } = await db.query<{ month: string; category_id: string | null; net: string }>(
    `SELECT to_char(l.posted_on, 'YYYY-MM') AS month, l.category_id,
            (-sum(l.amount_minor) FILTER (WHERE l.category_id IS NOT NULL OR l.amount_minor < 0))::text AS net
       FROM analytics_rollup l LEFT JOIN categories c ON c.id = l.category_id
      WHERE l.household_id = $1 AND l.posted_on >= ($2 || '-01')::date
        AND l.posted_on < (($3 || '-01')::date + interval '1 month')
        AND (c.id IS NULL OR c.kind <> 'income')
        AND ($4::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($4::uuid)))
        AND ($5::date IS NULL OR l.posted_on <= $5::date)
      GROUP BY 1, 2`,
    [householdId, fromMonth, toMonth, viewerId, asOf],
  );
  const byMonth = new Map<string, Map<string | null, bigint>>();
  for (const r of rows) {
    if (r.net === null) continue;
    const net = BigInt(r.net);
    if (net === 0n) continue;
    const m = byMonth.get(r.month) ?? new Map<string | null, bigint>();
    m.set(r.category_id, net);
    byMonth.set(r.month, m);
  }
  return byMonth;
}

/** Attributed spend never shows below zero: a month with more refunds than purchases spent nothing. */
function clampAttribution(x: ReturnType<typeof attributeSpend>): ReturnType<typeof attributeSpend> {
  for (const [k, v] of x.byBudgetedCategory) if (v < 0n) x.byBudgetedCategory.set(k, 0n);
  for (const [k, v] of x.unbudgeted) if (v <= 0n) x.unbudgeted.delete(k);
  return x;
}

/** Everything the budgets screen shows for one month. */
export async function computeBudgetMonth(db: Db, a: BudgetViewer, month: string) {
  const today = todayIn(a.settings.timezone);
  await refreshAnalyticsRollup(db, a.householdId);
  // the bills and this month's income do not depend on the others, so they start with them
  const [parentOf, rollRows, incomeRow, bills, income] = await Promise.all([
    categoryTree(db, a.householdId),
    db.query<{ category_id: string; from_month: string }>(
      "SELECT category_id, from_month FROM budget_rollover WHERE household_id = $1 AND from_month <= $2",
      [a.householdId, month],
    ),
    db.query<{ expected_income_minor: string }>(
      "SELECT expected_income_minor::text FROM budget_months WHERE household_id = $1 AND month = $2",
      [a.householdId, month],
    ),
    db.query<{ category_id: string | null; amt: string }>(
      `SELECT s.category_id, COALESCE(o.expected_minor, s.amount_minor)::text AS amt
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.household_id = $1 AND o.status = 'scheduled' AND s.status = 'active'
          AND s.kind IN ('bill','subscription','installment') AND trim(s.currency) = $2
          AND o.due_on >= ($3 || '-01')::date AND o.due_on < (($3 || '-01')::date + interval '1 month')
          -- a suggested match means the payment is already in the transactions (counted as spent): not to be set aside twice
          AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state IN ('suggested','confirmed'))`,
      [a.householdId, a.currency, month],
    ),
    db.query<{ n: string }>(
      `SELECT COALESCE(sum(amount_minor),0)::text AS n FROM analytics_rollup
        WHERE household_id = $1 AND amount_minor > 0 AND posted_on >= ($2 || '-01')::date
          AND posted_on < (($2 || '-01')::date + interval '1 month')
          AND ($3::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($3::uuid)))`,
      [a.householdId, month, a.userId],
    ),
  ]);

  // a window big enough for the earliest rollover and for six months of "typical" history
  const earliest = [
    ...rollRows.rows.map((r) => r.from_month),
    shiftMonth(month, -a.settings.budgetHistoryMonths),
  ].sort()[0] as string;
  const [budgetRows, spend] = await Promise.all([
    db.query<{ month: string; category_id: string; amount_minor: string }>(
      "SELECT month, category_id, amount_minor::text FROM budgets WHERE household_id = $1 AND month >= $2 AND month <= $3",
      [a.householdId, earliest, month],
    ),
    spendByMonth(db, a.householdId, a.userId, earliest, month, today),
  ]);
  const budgetsBy = new Map<string, Map<string, bigint>>(); // month -> category -> amount
  for (const r of budgetRows.rows) {
    const m = budgetsBy.get(r.month) ?? new Map<string, bigint>();
    m.set(r.category_id, BigInt(r.amount_minor));
    budgetsBy.set(r.month, m);
  }

  const attributedFor = (m: string) =>
    clampAttribution(
      attributeSpend(spend.get(m) ?? new Map(), parentOf, new Set((budgetsBy.get(m) ?? new Map()).keys())),
    );

  const thisBudget = budgetsBy.get(month) ?? new Map<string, bigint>();
  const thisSpend = attributedFor(month);

  // rollover carry per category
  const rolledIn = new Map<string, bigint>();
  for (const r of rollRows.rows) {
    const months = monthsBetween(r.from_month, month);
    if (months.length === 0) continue;
    const series = months.map((m) => ({
      budgetMinor: budgetsBy.get(m)?.get(r.category_id) ?? 0n,
      spentMinor: attributedFor(m).byBudgetedCategory.get(r.category_id) ?? 0n,
    }));
    rolledIn.set(r.category_id, carryForward(series));
  }

  // bills still to pay this month, set against the category they belong to
  const billsByCat = new Map<string | null, bigint>();
  for (const b of bills.rows)
    billsByCat.set(b.category_id, (billsByCat.get(b.category_id) ?? 0n) + BigInt(b.amt));
  const billsAttr = attributeSpend(billsByCat, parentOf, new Set(thisBudget.keys()));

  // typical month: median of the previous months' attributed spend for each budgeted category, quiet months counted as zero
  // (a category with no spending at all in the window has no typical month)
  const typical = new Map<string, bigint>();
  const prior = monthsBetween(shiftMonth(month, -a.settings.budgetHistoryMonths), month);
  for (const cat of thisBudget.keys()) {
    const vals = prior.map((m) => attributedFor(m).byBudgetedCategory.get(cat) ?? 0n);
    if (vals.some((v) => v > 0n)) typical.set(cat, medianMinor(vals));
  }

  const lines = [...thisBudget.entries()].map(([categoryId, budget]) => {
    const spent = thisSpend.byBudgetedCategory.get(categoryId) ?? 0n;
    const reserved = billsAttr.byBudgetedCategory.get(categoryId) ?? 0n;
    const carried = rolledIn.get(categoryId) ?? 0n;
    const l = budgetLine({
      budgetMinor: budget,
      rolledInMinor: carried,
      spentMinor: spent,
      billsReservedMinor: reserved,
      warnRatio: a.settings.budgetWarnPct / 100,
    });
    const roll = rollRows.rows.find((r) => r.category_id === categoryId);
    return {
      categoryId,
      budgetMinor: budget.toString(),
      rolledInMinor: carried.toString(),
      spentMinor: spent.toString(),
      availableMinor: l.availableMinor.toString(),
      remainingMinor: l.remainingMinor.toString(),
      billsReservedMinor: reserved.toString(),
      freeMinor: l.freeMinor.toString(),
      ratio: l.ratio,
      status: l.status,
      rolloverEnabled: !!roll,
      rolloverFrom: roll?.from_month ?? null,
      typicalMinor: (typical.get(categoryId) ?? 0n).toString(),
      suggestedDailyMinor: suggestedDailyMinor(l.freeMinor, today, month)?.toString() ?? null,
    };
  });

  // categories with a rollover switched on but no budget this month still carry money in
  const carriedOnly = [...rolledIn.entries()]
    .filter(([cat, v]) => v > 0n && !thisBudget.has(cat))
    .map(([categoryId, v]) => ({ categoryId, carriedMinor: v.toString() }));

  const unbudgeted = [...thisSpend.unbudgeted.entries()]
    .filter(([, v]) => v > 0n)
    .map(([categoryId, v]) => ({ categoryId, spentMinor: v.toString() }))
    .sort((x, y) => (BigInt(y.spentMinor) > BigInt(x.spentMinor) ? 1 : -1));

  const budgeted = [...thisBudget.values()].reduce((s, v) => s + v, 0n);
  const spentBudgeted = lines.reduce((s, l) => s + BigInt(l.spentMinor), 0n);
  const expected = incomeRow.rows[0] ? BigInt(incomeRow.rows[0].expected_income_minor) : null;

  return {
    month,
    currency: a.currency,
    lines,
    carriedOnly,
    unbudgeted,
    summary: {
      budgetedMinor: budgeted.toString(),
      spentOnBudgetedMinor: spentBudgeted.toString(),
      unbudgetedSpentMinor: unbudgeted.reduce((s, u) => s + BigInt(u.spentMinor), 0n).toString(),
      // the part of it with no category at all: it is real money gone, so "left to spend" takes it off too
      uncategorisedSpentMinor: (thisSpend.unbudgeted.get(null) ?? 0n).toString(),
      expectedIncomeMinor: expected === null ? null : expected.toString(),
      actualIncomeMinor: income.rows[0]?.n ?? "0",
      unallocatedMinor: expected === null ? null : (expected - budgeted).toString(),
    },
  };
}
