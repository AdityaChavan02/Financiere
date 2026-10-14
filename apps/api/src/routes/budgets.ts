import { BudgetInput, budgetStatus, spendingByCategory, type TxFact } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { requireAuth, requireWriter } from "../app.js";
import { assertOwnCategory } from "./categories.js";

const MonthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export async function budgetRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  /** Budget lines for a month with what has been spent against each. */
  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { month } = MonthQuery.parse(request.query);
    const budgets = await pool.query<{ category_id: string; amount_minor: string }>(
      "SELECT category_id, amount_minor::text FROM budgets WHERE household_id = $1 AND month = $2",
      [a.householdId, month],
    );
    const spent = await pool.query<{ category_id: string | null; amount_minor: string }>(
      `SELECT category_id, amount_minor::text FROM transactions
        WHERE household_id = $1 AND NOT is_transfer AND amount_minor < 0
          AND to_char(posted_on,'YYYY-MM') = $2`,
      [a.householdId, month],
    );
    const facts: TxFact[] = spent.rows.map((r) => ({
      date: `${month}-01`,
      amountMinor: BigInt(r.amount_minor),
      categoryId: r.category_id,
      isTransfer: false,
    }));
    const lines = budgetStatus(
      budgets.rows.map((b) => ({ categoryId: b.category_id, amountMinor: BigInt(b.amount_minor) })),
      spendingByCategory(facts),
    );
    return {
      month,
      lines: lines.map((l) => ({
        categoryId: l.categoryId,
        budgetMinor: l.budgetMinor.toString(),
        spentMinor: l.spentMinor.toString(),
        remainingMinor: l.remainingMinor.toString(),
        ratio: l.ratio,
        status: l.status,
      })),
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
}
