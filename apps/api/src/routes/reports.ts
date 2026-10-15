/**
 * Read-only aggregates for the dashboard and reports. Heavy lifting is done in SQL (GROUP BY on
 * indexed columns); the shaping/percent logic is the shared core code so web and API agree.
 */
import { cleanPayee, lastMonths, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { computeWealth } from "../wealth-service.js";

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
    const today = q.asOf ?? todayIn(a.settings.timezone);
    const months = lastMonths(today, q.months);
    const firstDay = `${months[0]}-01`;

    const thisMonth = months[months.length - 1] as string;
    // independent reads run together on separate connections
    const [flow, cats, uncategorized, recent, wealth] = await Promise.all([
      pool.query<{ month: string; income: string; expense: string; invested: string; loans: string }>(
        `SELECT to_char(l.posted_on,'YYYY-MM') AS month,
                COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0), 0)::text AS income,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0), 0)::text AS expense,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0
                   AND t.kind = 'investment_contribution'), 0)::text AS invested,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0
                   AND t.kind = 'loan_payment'), 0)::text AS loans
           FROM analytics_lines l JOIN transactions t ON t.id = l.transaction_id
          WHERE l.household_id = $1 AND l.posted_on >= $2 AND l.posted_on <= $3
            AND acct_visible(l.account_id, $4)
          GROUP BY 1`,
        [a.householdId, firstDay, today, a.userId],
      ),
      pool.query<{ category_id: string | null; total: string; n: string }>(
        `SELECT category_id, (-sum(amount_minor))::text AS total, count(*)::text AS n
           FROM analytics_lines
          WHERE household_id = $1 AND amount_minor < 0
            AND posted_on >= $2::date AND posted_on <= ($2::date + interval '1 month' - interval '1 day')
            AND acct_visible(account_id, $3)
          GROUP BY category_id ORDER BY sum(amount_minor) ASC LIMIT 12`,
        [a.householdId, `${thisMonth}-01`, a.userId],
      ),
      pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM transactions
          WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer AND NOT excluded AND NOT is_split
            AND acct_visible(account_id, $2)`,
        [a.householdId, a.userId],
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
           FROM transactions t WHERE t.household_id = $1 AND acct_visible(t.account_id, $2)
          ORDER BY t.posted_on DESC, t.id DESC LIMIT 8`,
        [a.householdId, a.userId],
      ),
      computeWealth(pool, {
        householdId: a.householdId,
        userId: a.userId,
        currency: a.currency,
        today,
        fxLookbackDays: a.settings.fxLookbackDays,
      }),
    ]);
    const flowBy = new Map(flow.rows.map((r) => [r.month, r]));
    return {
      currency: a.currency,
      asOf: today,
      cashflow: months.map((m) => {
        const r = flowBy.get(m);
        const income = BigInt(r?.income ?? "0");
        const expense = BigInt(r?.expense ?? "0");
        const invested = BigInt(r?.invested ?? "0");
        return {
          month: m,
          incomeMinor: income.toString(),
          expenseMinor: expense.toString(),
          // money put into investments and loan payments are inside "expense"; shown apart so a screen can say so
          investedMinor: invested.toString(),
          loanPaymentsMinor: (r?.loans ?? "0").toString(),
          netMinor: (income - expense).toString(),
          // what was kept: income less everything spent, with investing counted as kept
          keptMinor: (income - (expense - invested)).toString(),
        };
      }),
      spendingByCategory: cats.rows.map((c) => ({
        categoryId: c.category_id,
        totalMinor: c.total,
        count: Number(c.n),
      })),
      // the list above is the largest 12; this is everything beyond it, so the parts always add up to the month
      spendingOtherMinor: (() => {
        const listed = cats.rows.reduce((t, c) => t + BigInt(c.total), 0n);
        const total = BigInt(flowBy.get(thisMonth)?.expense ?? "0");
        return (total > listed ? total - listed : 0n).toString();
      })(),
      netWorth: {
        assetsMinor: wealth.assetsMinor.toString(),
        liabilitiesMinor: wealth.liabilitiesMinor.toString(),
        netMinor: wealth.netMinor.toString(),
        // accounts in another currency with no exchange rate yet: left out of the total, never guessed
        otherCurrencyAccounts: wealth.otherCurrencyAccounts + wealth.otherCurrencyItems,
        // where the figure comes from, so a screen can show its parts
        breakdown: wealth.lines.map((l) => ({
          key: l.key,
          label: l.label,
          valueMinor: l.valueMinor.toString(),
        })),
        // the oldest exchange rate that went into it (null when everything is in the household currency)
        rateAsOf: wealth.rateAsOf,
      },
      accounts: wealth.accounts.map((b) => ({
        id: b.id,
        name: b.name,
        kind: b.kind,
        currency: b.currency,
        balanceMinor: b.balanceMinor.toString(),
        homeBalanceMinor: b.homeMinor === null ? null : b.homeMinor.toString(),
      })),
      uncategorizedCount: Number(uncategorized.rows[0]?.n ?? 0),
      recent: recent.rows.map((r) => ({
        id: r.id,
        postedOn: r.posted_on,
        amountMinor: r.amount_minor,
        payee: r.payee,
        payeeClean: cleanPayee(r.payee),
        categoryId: r.category_id,
        accountId: r.account_id,
      })),
    };
  });
}
