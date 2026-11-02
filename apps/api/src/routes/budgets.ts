/**
 * Monthly budgets with sub-category inheritance, rollover of unused money, bills set aside, and an
 * expected-income plan. Everything derived (carry-in, spent, free) is computed on read from the
 * ledger, so it can never disagree with the transactions.
 */
import {
  monthsBetween,
  BudgetInput,
  MinorString,
  medianMinor,
  previousMonth,
  safeBigInt,
  todayIn,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { computeBudgetMonth, shiftMonth, spendByMonth } from "../budget-service.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict } from "../errors.js";
import { assertOwnCategory } from "./categories.js";

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const MonthQuery = z.object({ month: Month });

export async function budgetRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { month } = MonthQuery.parse(request.query);
    return computeBudgetMonth(pool, a, month);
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
      const from = body.fromMonth ?? todayIn(a.settings.timezone).slice(0, 7);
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
       ON CONFLICT (household_id, month) DO UPDATE SET expected_income_minor = EXCLUDED.expected_income_minor
         WHERE $4::boolean`,
      [a.householdId, body.from, body.to, body.overwrite],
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
    const from = shiftMonth(month, -a.settings.budgetHistoryMonths);
    const spend = await spendByMonth(pool, a.householdId, a.userId, from, previousMonth(month), todayIn(a.settings.timezone));
    const budgeted = await pool.query<{ category_id: string }>(
      "SELECT category_id FROM budgets WHERE household_id = $1 AND month = $2",
      [a.householdId, month],
    );
    const have = new Set(budgeted.rows.map((r) => r.category_id));
    // the typical cost is the median over the months of history, quiet months counted as zero (the same rule as the budget
    // screen); a category needs spending in at least two of those months to be suggested at all
    const window = monthsBetween(from, month);
    const cats = new Set<string>();
    for (const m of spend.values()) for (const [cat, v] of m) if (cat && !have.has(cat) && v > 0n) cats.add(cat);
    const suggestions = [...cats]
      .map((categoryId) => {
        const vals = window.map((m) => {
          const v = spend.get(m)?.get(categoryId) ?? 0n;
          // a month of more refunds than purchases is not a typical cost
          return v > 0n ? v : 0n;
        });
        return { categoryId, vals, months: vals.filter((v) => v > 0n).length };
      })
      .filter((x) => x.months >= 2)
      .map((x) => ({ categoryId: x.categoryId, typicalMinor: medianMinor(x.vals).toString(), months: x.months }))
      .sort((x, y) => (BigInt(y.typicalMinor) > BigInt(x.typicalMinor) ? 1 : -1))
      .slice(0, 12);
    return { month, suggestions };
  });
}
