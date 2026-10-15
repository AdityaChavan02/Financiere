/**
 * Monthly budgets with sub-category inheritance, rollover of unused money, bills set aside, and an
 * expected-income plan. Everything derived (carry-in, spent, free) is computed on read from the
 * ledger, so it can never disagree with the transactions.
 */
import {
  attributeSpend,
  BudgetInput,
  budgetLine,
  carryForward,
  MinorString,
  medianMinor,
  monthsBetween,
  previousMonth,
  safeBigInt,
  suggestedDailyMinor,
  todayIn,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict } from "../errors.js";
import { assertOwnCategory } from "./categories.js";

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const MonthQuery = z.object({ month: Month });

export async function budgetRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  async function categoryTree(householdId: string) {
    const { rows } = await pool.query<{ id: string; parent_id: string | null }>(
      "SELECT id, parent_id FROM categories WHERE household_id = $1",
      [householdId],
    );
    return new Map(rows.map((r) => [r.id, r.parent_id]));
  }

  /** Net spend per (month, category) over a month range; refunds reduce it, income categories read as zero. */
  async function spendByMonth(householdId: string, viewerId: string, fromMonth: string, toMonth: string) {
    const { rows } = await pool.query<{ month: string; category_id: string | null; net: string }>(
      `SELECT to_char(posted_on, 'YYYY-MM') AS month, category_id, (-sum(amount_minor))::text AS net
         FROM analytics_lines
        WHERE household_id = $1 AND posted_on >= ($2 || '-01')::date
          AND posted_on < (($3 || '-01')::date + interval '1 month')
          AND acct_visible(account_id, $4)
        GROUP BY 1, 2`,
      [householdId, fromMonth, toMonth, viewerId],
    );
    const byMonth = new Map<string, Map<string | null, bigint>>();
    for (const r of rows) {
      const net = BigInt(r.net);
      if (net <= 0n) continue;
      const m = byMonth.get(r.month) ?? new Map<string | null, bigint>();
      m.set(r.category_id, net);
      byMonth.set(r.month, m);
    }
    return byMonth;
  }

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { month } = MonthQuery.parse(request.query);
    const today = todayIn();

    const [parentOf, rollRows, incomeRow] = await Promise.all([
      categoryTree(a.householdId),
      pool.query<{ category_id: string; from_month: string }>(
        "SELECT category_id, from_month FROM budget_rollover WHERE household_id = $1 AND from_month <= $2",
        [a.householdId, month],
      ),
      pool.query<{ expected_income_minor: string }>(
        "SELECT expected_income_minor::text FROM budget_months WHERE household_id = $1 AND month = $2",
        [a.householdId, month],
      ),
    ]);

    // a window big enough for the earliest rollover and for six months of "typical" history
    const earliest = [...rollRows.rows.map((r) => r.from_month), shiftMonth(month, -6)].sort()[0] as string;
    const [budgetRows, spend] = await Promise.all([
      pool.query<{ month: string; category_id: string; amount_minor: string }>(
        "SELECT month, category_id, amount_minor::text FROM budgets WHERE household_id = $1 AND month >= $2 AND month <= $3",
        [a.householdId, earliest, month],
      ),
      spendByMonth(a.householdId, a.userId, earliest, month),
    ]);
    const budgetsBy = new Map<string, Map<string, bigint>>(); // month -> category -> amount
    for (const r of budgetRows.rows) {
      const m = budgetsBy.get(r.month) ?? new Map<string, bigint>();
      m.set(r.category_id, BigInt(r.amount_minor));
      budgetsBy.set(r.month, m);
    }

    const attributedFor = (m: string) =>
      attributeSpend(spend.get(m) ?? new Map(), parentOf, new Set((budgetsBy.get(m) ?? new Map()).keys()));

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
    const bills = await pool.query<{ category_id: string | null; amt: string }>(
      `SELECT s.category_id, COALESCE(o.expected_minor, s.amount_minor)::text AS amt
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.household_id = $1 AND o.status = 'scheduled' AND s.status = 'active'
          AND s.kind IN ('bill','subscription','installment') AND trim(s.currency) = $2
          AND to_char(o.due_on, 'YYYY-MM') = $3
          AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state = 'confirmed')`,
      [a.householdId, a.currency, month],
    );
    const billsByCat = new Map<string | null, bigint>();
    for (const b of bills.rows)
      billsByCat.set(b.category_id, (billsByCat.get(b.category_id) ?? 0n) + BigInt(b.amt));
    const billsAttr = attributeSpend(billsByCat, parentOf, new Set(thisBudget.keys()));

    // typical month: median of the previous six months' attributed spend for each budgeted category
    const typical = new Map<string, bigint>();
    const prior = monthsBetween(shiftMonth(month, -6), month);
    for (const cat of thisBudget.keys()) {
      const vals = prior.map((m) => attributedFor(m).byBudgetedCategory.get(cat) ?? 0n).filter((v) => v > 0n);
      if (vals.length > 0) typical.set(cat, medianMinor(vals));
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

    const income = await pool.query<{ n: string }>(
      `SELECT COALESCE(sum(amount_minor),0)::text AS n FROM analytics_lines
        WHERE household_id = $1 AND amount_minor > 0 AND to_char(posted_on,'YYYY-MM') = $2
          AND acct_visible(account_id, $3)`,
      [a.householdId, month, a.userId],
    );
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
        expectedIncomeMinor: expected === null ? null : expected.toString(),
        actualIncomeMinor: income.rows[0]?.n ?? "0",
        unallocatedMinor: expected === null ? null : (expected - budgeted).toString(),
      },
    };
  });

  /** Set (or change) the budget for one category in one month. Zero removes the line. */
  app.put("/", async (request) => {
    const a = requireWriter(request);
    const input = BudgetInput.parse(request.body);
    await assertOwnCategory(app, a.householdId, input.categoryId);
    if (BigInt(input.amountMinor) === 0n) {
      await pool.query("DELETE FROM budgets WHERE household_id=$1 AND month=$2 AND category_id=$3", [
        a.householdId,
        input.month,
        input.categoryId,
      ]);
    } else {
      await pool.query(
        `INSERT INTO budgets (household_id, month, category_id, amount_minor) VALUES ($1,$2,$3,$4)
         ON CONFLICT (household_id, month, category_id) DO UPDATE SET amount_minor = EXCLUDED.amount_minor`,
        [a.householdId, input.month, input.categoryId, input.amountMinor],
      );
    }
    await audit(pool, request, "budget.set", "budget", `${input.month}:${input.categoryId}`);
    return { ok: true };
  });

  /** Switch carry-over on (from a month) or off for a category. */
  app.put("/rollover", async (request) => {
    const a = requireWriter(request);
    const body = z
      .object({ categoryId: Uuid, enabled: z.boolean(), fromMonth: Month.optional() })
      .parse(request.body);
    await assertOwnCategory(app, a.householdId, body.categoryId);
    if (body.enabled) {
      const from = body.fromMonth ?? todayIn().slice(0, 7);
      await pool.query(
        `INSERT INTO budget_rollover (household_id, category_id, from_month) VALUES ($1,$2,$3)
         ON CONFLICT (household_id, category_id) DO UPDATE SET from_month = EXCLUDED.from_month`,
        [a.householdId, body.categoryId, from],
      );
    } else {
      await pool.query("DELETE FROM budget_rollover WHERE household_id = $1 AND category_id = $2", [
        a.householdId,
        body.categoryId,
      ]);
    }
    await audit(pool, request, "budget.rollover", "budget", body.categoryId, { enabled: body.enabled });
    return { ok: true };
  });

  app.put("/income", async (request) => {
    const a = requireWriter(request);
    const body = z.object({ month: Month, expectedIncomeMinor: MinorString.nullable() }).parse(request.body);
    if (body.expectedIncomeMinor === null) {
      await pool.query("DELETE FROM budget_months WHERE household_id = $1 AND month = $2", [
        a.householdId,
        body.month,
      ]);
    } else {
      await pool.query(
        `INSERT INTO budget_months (household_id, month, expected_income_minor) VALUES ($1,$2,$3)
         ON CONFLICT (household_id, month) DO UPDATE SET expected_income_minor = EXCLUDED.expected_income_minor`,
        [a.householdId, body.month, body.expectedIncomeMinor],
      );
    }
    return { ok: true };
  });

  /** Start a month from another one. Never overwrites an amount already set unless asked. */
  app.post("/copy", async (request) => {
    const a = requireWriter(request);
    const body = z
      .object({ from: Month, to: Month, overwrite: z.boolean().default(false) })
      .parse(request.body);
    if (body.from === body.to) throw badRequest("Choose two different months");
    const res = await pool.query(
      `INSERT INTO budgets (household_id, month, category_id, amount_minor)
       SELECT household_id, $3, category_id, amount_minor FROM budgets WHERE household_id = $1 AND month = $2
       ON CONFLICT (household_id, month, category_id)
       DO UPDATE SET amount_minor = EXCLUDED.amount_minor WHERE $4::boolean`,
      [a.householdId, body.from, body.to, body.overwrite],
    );
    const inc = await pool.query(
      `INSERT INTO budget_months (household_id, month, expected_income_minor)
       SELECT household_id, $3, expected_income_minor FROM budget_months WHERE household_id = $1 AND month = $2
       ON CONFLICT DO NOTHING`,
      [a.householdId, body.from, body.to],
    );
    await audit(pool, request, "budget.copy", "budget", `${body.from}>${body.to}`, { lines: res.rowCount });
    return { copied: res.rowCount ?? 0, incomeCopied: (inc.rowCount ?? 0) > 0 };
  });

  /** Move budget from one category to another within a month (a transfer between envelopes). */
  app.post("/move", async (request) => {
    const a = requireWriter(request);
    const body = z
      .object({ month: Month, fromCategoryId: Uuid, toCategoryId: Uuid, amountMinor: MinorString })
      .parse(request.body);
    if (body.fromCategoryId === body.toCategoryId) throw badRequest("Choose two different categories");
    const amount = safeBigInt(body.amountMinor);
    if (amount === null || amount <= 0n) throw badRequest("Enter an amount above zero");
    await assertOwnCategory(app, a.householdId, body.fromCategoryId);
    await assertOwnCategory(app, a.householdId, body.toCategoryId);
    await withTransaction(pool, async (db) => {
      const src = await db.query<{ amount_minor: string }>(
        "SELECT amount_minor::text FROM budgets WHERE household_id=$1 AND month=$2 AND category_id=$3 FOR UPDATE",
        [a.householdId, body.month, body.fromCategoryId],
      );
      const have = BigInt(src.rows[0]?.amount_minor ?? "0");
      if (amount > have) throw conflict("That is more than is budgeted in the category you are moving from");
      if (have - amount === 0n) {
        await db.query("DELETE FROM budgets WHERE household_id=$1 AND month=$2 AND category_id=$3", [
          a.householdId,
          body.month,
          body.fromCategoryId,
        ]);
      } else {
        await db.query(
          "UPDATE budgets SET amount_minor = $4 WHERE household_id=$1 AND month=$2 AND category_id=$3",
          [a.householdId, body.month, body.fromCategoryId, (have - amount).toString()],
        );
      }
      await db.query(
        `INSERT INTO budgets (household_id, month, category_id, amount_minor) VALUES ($1,$2,$3,$4)
         ON CONFLICT (household_id, month, category_id) DO UPDATE SET amount_minor = budgets.amount_minor + EXCLUDED.amount_minor`,
        [a.householdId, body.month, body.toCategoryId, amount.toString()],
      );
    });
    await audit(pool, request, "budget.move", "budget", body.month, { amountMinor: body.amountMinor });
    return { ok: true };
  });

  /** What each not-yet-budgeted category typically costs: a starting point for a new month. */
  app.get("/suggest", async (request) => {
    const a = requireAuth(request);
    const { month } = MonthQuery.parse(request.query);
    const from = shiftMonth(month, -6);
    const spend = await spendByMonth(a.householdId, a.userId, from, previousMonth(month));
    const budgeted = await pool.query<{ category_id: string }>(
      "SELECT category_id FROM budgets WHERE household_id = $1 AND month = $2",
      [a.householdId, month],
    );
    const have = new Set(budgeted.rows.map((r) => r.category_id));
    const perCat = new Map<string, bigint[]>();
    for (const m of spend.values()) {
      for (const [cat, v] of m) {
        if (!cat || have.has(cat)) continue;
        const list = perCat.get(cat) ?? [];
        list.push(v);
        perCat.set(cat, list);
      }
    }
    const suggestions = [...perCat.entries()]
      .filter(([, v]) => v.length >= 2)
      .map(([categoryId, v]) => ({ categoryId, typicalMinor: medianMinor(v).toString(), months: v.length }))
      .sort((x, y) => (BigInt(y.typicalMinor) > BigInt(x.typicalMinor) ? 1 : -1))
      .slice(0, 12);
    return { month, suggestions };
  });
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}
