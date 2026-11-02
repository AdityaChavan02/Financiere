/**
 * Read-only aggregates for the dashboard and reports. Heavy lifting is done in SQL (GROUP BY on
 * indexed columns); the shaping/percent logic is the shared core code so web and API agree.
 */
import { cleanPayee, keptMinor, lastMonths, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { FLOW_FROM, flow } from "../flow-sql.js";
import { computeWealth, recordNetWorth } from "../wealth-service.js";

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
  // the same meaning of income, spending and kept as home and the insights (packages/core definitions.ts)
  const F = flow();

  /**
   * A financial year, month by month: income, spending, what went into investments and loans, and what was kept.
   * The year starts in the month the household chose (April in India). `year` is the calendar year it starts in.
   */
  app.get("/fiscal-year", async (request) => {
    const a = requireAuth(request);
    const q = z.object({ year: z.coerce.number().int().min(1990).max(2200).optional() }).parse(request.query);
    const today = todayIn(a.settings.timezone);
    const startMonth = a.settings.fiscalYearStartMonth;
    const thisYear = Number(today.slice(0, 4));
    const thisMonth = Number(today.slice(5, 7));
    const startYear = q.year ?? (thisMonth >= startMonth ? thisYear : thisYear - 1);

    const monthsOf = (y: number) =>
      Array.from({ length: 12 }, (_, i) => {
        const m0 = startMonth - 1 + i;
        return `${y + Math.floor(m0 / 12)}-${String((m0 % 12) + 1).padStart(2, "0")}`;
      });
    const rowsFor = async (y: number) => {
      const months = monthsOf(y);
      const from = `${months[0]}-01`;
      const last = months[11] as string;
      const { rows } = await pool.query<{
        month: string;
        income: string;
        expense: string;
        invested: string;
        loans: string;
      }>(
        `SELECT to_char(l.posted_on,'YYYY-MM') AS month,
                ${F.income}::text AS income, ${F.spent}::text AS expense,
                ${F.invested}::text AS invested, ${F.loans}::text AS loans
           FROM ${FLOW_FROM}
          WHERE l.household_id = $1 AND l.posted_on >= $2::date
            AND l.posted_on < ($3 || '-01')::date + interval '1 month' AND ($4::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($4::uuid)))
          GROUP BY 1`,
        [a.householdId, from, last, a.userId],
      );
      const by = new Map(rows.map((r) => [r.month, r]));
      const out = months.map((m) => {
        const r = by.get(m);
        const income = BigInt(r?.income ?? "0");
        const expense = BigInt(r?.expense ?? "0");
        const invested = BigInt(r?.invested ?? "0");
        const loans = BigInt(r?.loans ?? "0");
        return {
          month: m,
          income,
          expense,
          invested,
          loans,
          kept: keptMinor({ incomeMinor: income, spentMinor: expense, investedMinor: invested }),
        };
      });
      const sum = (f: (r: (typeof out)[number]) => bigint) => out.reduce((t, r) => t + f(r), 0n);
      return {
        months: out,
        totals: {
          income: sum((r) => r.income),
          expense: sum((r) => r.expense),
          invested: sum((r) => r.invested),
          loans: sum((r) => r.loans),
          kept: sum((r) => r.kept),
        },
      };
    };
    const [cur, prev] = await Promise.all([rowsFor(startYear), rowsFor(startYear - 1)]);
    const wire = (t: Awaited<ReturnType<typeof rowsFor>>["totals"]) => ({
      incomeMinor: t.income.toString(),
      expenseMinor: t.expense.toString(),
      investedMinor: t.invested.toString(),
      loanPaymentsMinor: t.loans.toString(),
      keptMinor: t.kept.toString(),
    });
    // months of this financial year that have begun: a part-year is compared with the same months of the year before
    const thisMonthKey = today.slice(0, 7);
    const elapsed = cur.months.filter((r) => r.month <= thisMonthKey).length;
    const sameMonthsPrev = prev.months.slice(0, elapsed);
    const sumOf = (rows: typeof sameMonthsPrev, f: (r: (typeof sameMonthsPrev)[number]) => bigint) =>
      rows.reduce((t, r) => t + f(r), 0n);
    const first = monthsOf(startYear)[0] as string;
    const end = monthsOf(startYear)[11] as string;
    return {
      currency: a.currency,
      startYear,
      startsOn: `${first}-01`,
      endsOn: end,
      label:
        startMonth === 1
          ? String(startYear)
          : `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
      elapsedMonths: elapsed,
      months: cur.months.map((r) => ({
        month: r.month,
        // a month that has not begun: shown empty, not as a month with nothing in it
        future: r.month > thisMonthKey,
        incomeMinor: r.income.toString(),
        expenseMinor: r.expense.toString(),
        investedMinor: r.invested.toString(),
        loanPaymentsMinor: r.loans.toString(),
        keptMinor: r.kept.toString(),
      })),
      totals: wire(cur.totals),
      previous: {
        startYear: startYear - 1,
        totals: wire(prev.totals),
        // the year before, over only the months this year has had, so the two can be set side by side
        sameMonths: wire({
          income: sumOf(sameMonthsPrev, (r) => r.income),
          expense: sumOf(sameMonthsPrev, (r) => r.expense),
          invested: sumOf(sameMonthsPrev, (r) => r.invested),
          loans: sumOf(sameMonthsPrev, (r) => r.loans),
          kept: sumOf(sameMonthsPrev, (r) => r.kept),
        }),
      },
    };
  });

  /**
   * Net worth over time: the last day recorded in each month for this person's own view, newest last. Today is recorded
   * first, so the line always ends at the figure the dashboard shows. Months nobody recorded are not in the list.
   */
  app.get("/net-worth-history", async (request) => {
    const a = requireAuth(request);
    const today = todayIn(a.settings.timezone);
    await recordNetWorth(pool, {
      householdId: a.householdId,
      userId: a.userId,
      currency: a.currency,
      today,
      fxLookbackDays: a.settings.fxLookbackDays,
    });
    const { rows } = await pool.query<{
      month: string;
      day: string;
      net: string;
      assets: string;
      liabilities: string;
      liquid: string;
      not_counted: number;
    }>(
      `SELECT DISTINCT ON (to_char(snapshot_date,'YYYY-MM')) to_char(snapshot_date,'YYYY-MM') AS month,
              to_char(snapshot_date,'YYYY-MM-DD') AS day, net_minor::text AS net, assets_minor::text AS assets,
              liabilities_minor::text AS liabilities, liquid_minor::text AS liquid, not_counted
         FROM net_worth_snapshots
        WHERE user_id = $1 AND currency = $2 AND snapshot_date > ($3::date - interval '25 months')
        ORDER BY to_char(snapshot_date,'YYYY-MM'), snapshot_date DESC`,
      [a.userId, a.currency, today],
    );
    const first = await pool.query<{ day: string }>(
      "SELECT to_char(min(snapshot_date),'YYYY-MM-DD') AS day FROM net_worth_snapshots WHERE user_id = $1 AND currency = $2",
      [a.userId, a.currency],
    );
    return {
      currency: a.currency,
      since: first.rows[0]?.day ?? today,
      points: rows.map((r) => ({
        month: r.month,
        date: r.day,
        netMinor: r.net,
        assetsMinor: r.assets,
        liabilitiesMinor: r.liabilities,
        liquidMinor: r.liquid,
        notCounted: r.not_counted,
      })),
    };
  });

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
                ${F.income}::text AS income, ${F.spent}::text AS expense,
                ${F.invested}::text AS invested, ${F.loans}::text AS loans
           FROM ${FLOW_FROM}
          WHERE l.household_id = $1 AND l.posted_on >= $2 AND l.posted_on <= $3
            AND ($4::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($4::uuid)))
          GROUP BY 1`,
        [a.householdId, firstDay, today, a.userId],
      ),
      // where it went, rolled up to the top-level category (Food = groceries + restaurants + cafes), measured the same way as
      // everything else: a debit, less refunds in an expense category
      pool.query<{ category_id: string | null; total: string; n: string }>(
        `WITH RECURSIVE root AS (
            SELECT id, id AS root_id FROM categories WHERE household_id = $1 AND parent_id IS NULL
            UNION ALL
            SELECT c.id, r.root_id FROM categories c JOIN root r ON c.parent_id = r.id WHERE c.household_id = $1)
          SELECT r.root_id AS category_id, ${F.spent}::text AS total, count(*)::text AS n
            FROM ${FLOW_FROM} LEFT JOIN root r ON r.id = l.category_id
           WHERE l.household_id = $1 AND (l.amount_minor < 0 OR c.kind = 'expense')
             AND l.posted_on >= $2::date AND l.posted_on <= ($2::date + interval '1 month' - interval '1 day')
             AND l.posted_on <= $4::date
             AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))
           GROUP BY r.root_id ORDER BY ${F.spent} DESC LIMIT 12`,
        [a.householdId, `${thisMonth}-01`, a.userId, today],
      ),
      pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM transactions
          WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer AND NOT excluded AND NOT is_split
            AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))`,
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
           FROM transactions t WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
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
          keptMinor: keptMinor({
            incomeMinor: income,
            spentMinor: expense,
            investedMinor: invested,
          }).toString(),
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
        liquidMinor: wealth.liquidMinor.toString(),
        lockedMinor: wealth.lockedMinor.toString(),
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
