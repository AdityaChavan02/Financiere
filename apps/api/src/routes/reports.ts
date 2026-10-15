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
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export async function reportRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/dashboard", async (request) => {
    const a = requireAuth(request);
    const q = Range.parse(request.query);
    const today = q.asOf ?? todayIn();
    const months = lastMonths(today, q.months);
    const firstDay = `${months[0]}-01`;

    const thisMonth = months[months.length - 1] as string;
    // independent reads run together on separate connections
    const [flow, cats, balances, uncategorized, recent] = await Promise.all([
      pool.query<{ month: string; income: string; expense: string }>(
        `SELECT to_char(posted_on,'YYYY-MM') AS month,
                COALESCE(sum(amount_minor) FILTER (WHERE amount_minor > 0), 0)::text AS income,
                COALESCE(-sum(amount_minor) FILTER (WHERE amount_minor < 0), 0)::text AS expense
           FROM analytics_lines
          WHERE household_id = $1 AND posted_on >= $2 AND posted_on <= $3
          GROUP BY 1`,
        [a.householdId, firstDay, today],
      ),
      pool.query<{ category_id: string | null; total: string; n: string }>(
        `SELECT category_id, (-sum(amount_minor))::text AS total, count(*)::text AS n
           FROM analytics_lines
          WHERE household_id = $1 AND amount_minor < 0
            AND posted_on >= $2::date AND posted_on <= ($2::date + interval '1 month' - interval '1 day')
          GROUP BY category_id ORDER BY sum(amount_minor) ASC LIMIT 12`,
        [a.householdId, `${thisMonth}-01`],
      ),
      pool.query<{ id: string; name: string; kind: string; currency: string; balance: string }>(
        `SELECT a.id, a.name, a.kind, trim(a.currency) AS currency,
                (a.opening_balance_minor + COALESCE(t.total_minor, 0))::text AS balance
           FROM accounts a LEFT JOIN account_totals t ON t.account_id = a.id
          WHERE a.household_id = $1 AND NOT a.archived`,
        [a.householdId],
      ),
      pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM transactions WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer AND NOT excluded AND NOT is_split",
        [a.householdId],
      ),
      pool.query<{
        id: string;
        posted_on: string;
        amount_minor: string;
        payee: string;
        category_id: string | null;
        account_id: string;
      }>(
        `SELECT t.id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text, t.payee, t.category_id, t.account_id
           FROM transactions t WHERE t.household_id = $1 ORDER BY t.posted_on DESC, t.id DESC LIMIT 8`,
        [a.householdId],
      ),
    ]);
    const flowBy = new Map(flow.rows.map((r) => [r.month, r]));
    // net worth is only meaningful within one currency; we report the household currency and flag the rest
    const home = balances.rows.filter((b) => b.currency === a.currency);
    const nw = netWorth(
      home.map((b) => ({
        balanceMinor: BigInt(b.balance),
        isLiability: LIABILITY_KINDS.includes(b.kind as never),
      })),
    );

    return {
      currency: a.currency,
      asOf: today,
      cashflow: months.map((m) => {
        const r = flowBy.get(m);
        const income = BigInt(r?.income ?? "0");
        const expense = BigInt(r?.expense ?? "0");
        return {
          month: m,
          incomeMinor: income.toString(),
          expenseMinor: expense.toString(),
          netMinor: (income - expense).toString(),
        };
      }),
      spendingByCategory: cats.rows.map((c) => ({
        categoryId: c.category_id,
        totalMinor: c.total,
        count: Number(c.n),
      })),
      netWorth: {
        assetsMinor: nw.assetsMinor.toString(),
        liabilitiesMinor: nw.liabilitiesMinor.toString(),
        netMinor: nw.netMinor.toString(),
        otherCurrencyAccounts: balances.rows.length - home.length,
      },
      accounts: balances.rows.map((b) => ({
        id: b.id,
        name: b.name,
        kind: b.kind,
        currency: b.currency,
        balanceMinor: b.balance,
      })),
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
