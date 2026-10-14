/**
 * Read-only aggregates for the dashboard and reports. Heavy lifting is done in SQL (GROUP BY on
 * indexed columns); the shaping/percent logic is the shared core code so web and API agree.
 */
import { LIABILITY_KINDS, lastMonths, netWorth, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";

const Range = z.object({
  months: z.coerce.number().int().min(1).max(36).default(6),
  /** Reference date; defaults to today in the household's zone. Mainly for tests. */
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function reportRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/dashboard", async (request) => {
    const a = requireAuth(request);
    const q = Range.parse(request.query);
    const today = q.asOf ?? todayIn();
    const months = lastMonths(today, q.months);
    const firstDay = `${months[0]}-01`;

    const flow = await pool.query<{ month: string; income: string; expense: string }>(
      `SELECT to_char(posted_on,'YYYY-MM') AS month,
              COALESCE(sum(amount_minor) FILTER (WHERE amount_minor > 0), 0)::text AS income,
              COALESCE(-sum(amount_minor) FILTER (WHERE amount_minor < 0), 0)::text AS expense
         FROM transactions
        WHERE household_id = $1 AND NOT is_transfer AND posted_on >= $2 AND posted_on <= $3
        GROUP BY 1`,
      [a.householdId, firstDay, today],
    );
    const flowBy = new Map(flow.rows.map((r) => [r.month, r]));

    const thisMonth = months[months.length - 1] as string;
    const cats = await pool.query<{ category_id: string | null; total: string; n: string }>(
      `SELECT category_id, (-sum(amount_minor))::text AS total, count(*)::text AS n
         FROM transactions
        WHERE household_id = $1 AND NOT is_transfer AND amount_minor < 0
          AND to_char(posted_on,'YYYY-MM') = $2
        GROUP BY category_id ORDER BY sum(amount_minor) ASC LIMIT 12`,
      [a.householdId, thisMonth],
    );

    const balances = await pool.query<{ id: string; name: string; kind: string; currency: string; balance: string }>(
      `SELECT a.id, a.name, a.kind, trim(a.currency) AS currency,
              (a.opening_balance_minor + COALESCE((SELECT sum(amount_minor) FROM transactions t WHERE t.account_id = a.id), 0))::text AS balance
         FROM accounts a WHERE a.household_id = $1 AND NOT a.archived`,
      [a.householdId],
    );
    // net worth is only meaningful within one currency; we report the household currency and flag the rest
    const home = balances.rows.filter((b) => b.currency === a.currency);
    const nw = netWorth(
      home.map((b) => ({ balanceMinor: BigInt(b.balance), isLiability: LIABILITY_KINDS.includes(b.kind as never) })),
    );

    const uncategorized = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM transactions WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer",
      [a.householdId],
    );
    const recent = await pool.query<{
      id: string;
      posted_on: string;
      amount_minor: string;
      payee: string;
      category_id: string | null;
      account_id: string;
    }>(
      `SELECT id, to_char(posted_on,'YYYY-MM-DD') AS posted_on, amount_minor::text, payee, category_id, account_id
         FROM transactions WHERE household_id = $1 ORDER BY posted_on DESC, id DESC LIMIT 8`,
      [a.householdId],
    );

    return {
      currency: a.currency,
      asOf: today,
      cashflow: months.map((m) => {
        const r = flowBy.get(m);
        const income = BigInt(r?.income ?? "0");
        const expense = BigInt(r?.expense ?? "0");
        return { month: m, incomeMinor: income.toString(), expenseMinor: expense.toString(), netMinor: (income - expense).toString() };
      }),
      spendingByCategory: cats.rows.map((c) => ({ categoryId: c.category_id, totalMinor: c.total, count: Number(c.n) })),
      netWorth: {
        assetsMinor: nw.assetsMinor.toString(),
        liabilitiesMinor: nw.liabilitiesMinor.toString(),
        netMinor: nw.netMinor.toString(),
        otherCurrencyAccounts: balances.rows.length - home.length,
      },
      accounts: balances.rows.map((b) => ({ id: b.id, name: b.name, kind: b.kind, currency: b.currency, balanceMinor: b.balance })),
      uncategorizedCount: Number(uncategorized.rows[0]?.n ?? 0),
      recent: recent.rows.map((r) => ({
        id: r.id,
        postedOn: r.posted_on,
        amountMinor: r.amount_minor,
        payee: r.payee,
        categoryId: r.category_id,
        accountId: r.account_id,
      })),
    };
  });
}
