/**
 * The home screen's one question: "where do I stand this month?"
 *
 * Money overview (received, spent, saved, left to spend), what is coming up in the next 7, 30 and 60 days,
 * short plain-language insights each with the evidence behind it, and a setup checklist for new households.
 * Everything is computed from the viewer's own visible accounts, in the household currency.
 */
import { todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { computeBudgetMonth } from "../budget-service.js";
import { computeInsights } from "../insights-service.js";

const Query = z.object({
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const pct = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 1000n) / whole) / 10 : 0);

export async function homeRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/api/home", async (request) => {
    const a = requireAuth(request);
    const { asOf } = Query.parse(request.query);
    const today = asOf ?? todayIn(a.settings.timezone);
    const month = today.slice(0, 7);
    const h = a.householdId;
    const u = a.userId;

    // every read starts now, together: the screen waits for the slowest one, not for the sum of them all
    const [flow, bills, setup, pend, funds, budgetMonth, shared, oneTime] = await Promise.all([
      pool.query<{
        inc: string;
        exp: string;
        pinc: string;
        pexp: string;
        pinc_same: string;
        pexp_full: string;
        inv: string;
        loans: string;
      }>(
        `WITH m AS (SELECT date_trunc('month', $2::date)::date AS start)
         SELECT COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on >= m.start), 0)::text AS inc,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.start), 0)::text AS exp,
                COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on < m.start), 0)::text AS pinc,
                COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on < m.start
                   AND l.posted_on <= LEAST((m.start - interval '1 month')::date + ($2::date - m.start), m.start - 1)), 0)::text AS pinc_same,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on < m.start
                   AND l.posted_on <= LEAST((m.start - interval '1 month')::date + ($2::date - m.start), m.start - 1)), 0)::text AS pexp,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on < m.start), 0)::text AS pexp_full,
                -- money put into investments counts as spent for the budget but as saved for "what you kept"
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.start
                   AND t.kind = 'investment_contribution'), 0)::text AS inv,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.start
                   AND t.kind = 'loan_payment'), 0)::text AS loans
           FROM analytics_lines l JOIN transactions t ON t.id = l.transaction_id, m
          WHERE l.household_id = $1 AND l.posted_on >= m.start - interval '1 month' AND l.posted_on <= $2::date
            AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))`,
        [h, today, u],
      ),
      pool.query<{
        id: string;
        name: string;
        kind: string;
        due_on: string;
        amount: string;
        currency: string;
        overdue: boolean;
      }>(
        `SELECT o.id, s.name, s.kind, to_char(o.due_on,'YYYY-MM-DD') AS due_on,
                COALESCE(o.expected_minor, s.amount_minor)::text AS amount, trim(s.currency) AS currency,
                (o.due_on < $2::date) AS overdue
           FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
          WHERE o.household_id = $1 AND o.status = 'scheduled' AND s.status = 'active'
            AND o.due_on <= $2::date + 60 AND o.due_on >= $2::date - 60
            AND (o.snoozed_until IS NULL OR o.snoozed_until <= $2::date OR o.due_on < $2::date)
            AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state = 'confirmed')
            AND ($3::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($3::uuid)))
          ORDER BY o.due_on, s.name`,
        [h, today, u],
      ),
      pool.query<{
        accounts: string;
        transactions: string;
        budgets: string;
        bills: string;
        goals: string;
        members: string;
      }>(
        `SELECT (SELECT count(*) FROM accounts WHERE household_id = $1 AND ($2::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($2::uuid))) AND NOT archived)::text AS accounts,
                (SELECT COALESCE(sum(tt.tx_count), 0) FROM account_totals tt JOIN accounts x ON x.id = tt.account_id
                  WHERE x.household_id = $1 AND ($2::uuid IS NULL OR x.id IN (SELECT visible_accounts($2::uuid))))::text AS transactions,
                (SELECT count(*) FROM budgets WHERE household_id = $1)::text AS budgets,
                (SELECT count(*) FROM recurring_series WHERE household_id = $1 AND status = 'active')::text AS bills,
                (SELECT count(*) FROM goals WHERE household_id = $1 AND state <> 'archived')::text AS goals,
                (SELECT count(*) FROM users WHERE household_id = $1 AND NOT disabled)::text AS members`,
        [h, u],
      ),
      pool.query<{ direction: string; outstanding: string; due: string; n: string; overdue: string }>(
        `SELECT i.direction,
                COALESCE(sum(i.amount_minor - COALESCE((SELECT sum(amount_minor) FROM pending_settlements s WHERE s.item_id = i.id), 0)), 0)::text AS outstanding,
                -- what is owed and due by the end of this month (or already overdue)
                COALESCE(sum(i.amount_minor - COALESCE((SELECT sum(amount_minor) FROM pending_settlements s WHERE s.item_id = i.id), 0))
                  FILTER (WHERE i.due_on IS NOT NULL
                          AND i.due_on <= (date_trunc('month', $2::date) + interval '1 month - 1 day')::date), 0)::text AS due,
                count(*)::text AS n,
                count(*) FILTER (WHERE i.due_on < $2::date)::text AS overdue
           FROM pending_items i
          WHERE i.household_id = $1 AND i.status = 'open' AND trim(i.currency) = $3
          GROUP BY i.direction`,
        [h, today, a.currency],
      ),
      pool.query<{ id: string; name: string; target: string; saved: string; target_on: string | null }>(
        `SELECT f.id, f.name, f.target_minor::text AS target, to_char(f.target_on,'YYYY-MM-DD') AS target_on,
                COALESCE((SELECT sum(amount_minor) FROM sinking_contributions c WHERE c.fund_id = f.id), 0)::text AS saved
           FROM sinking_funds f
          WHERE f.household_id = $1 AND f.status = 'active' AND trim(f.currency) = $2
          ORDER BY f.target_on NULLS LAST, lower(f.name) LIMIT 4`,
        [h, a.currency],
      ),
      computeBudgetMonth(pool, a, month),
      computeInsights(pool, a),
      pool.query<{ n: string }>(
        `SELECT COALESCE(-sum(t.amount_minor), 0)::text AS n FROM transactions t
        WHERE t.household_id = $1 AND t.kind = 'one_time' AND NOT t.excluded AND NOT t.is_transfer
          AND t.amount_minor < 0 AND t.posted_on >= date_trunc('month', $2::date) AND t.posted_on <= $2::date
          AND ($3::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($3::uuid)))`,
        [h, today, u],
      ),
    ]);

    const f = flow.rows[0];
    const received = BigInt(f?.inc ?? "0");
    const spent = BigInt(f?.exp ?? "0");
    const invested = BigInt(f?.inv ?? "0");
    const loanPayments = BigInt(f?.loans ?? "0");
    // what the household kept: money put into investments is saved, not spent
    const keptMinor = received - (spent - invested);

    // bills, subscriptions and instalments still to pay this month (what "left to spend" must hold back)
    const payKinds = new Set(["bill", "subscription", "installment"]);
    let stillToPay = 0n;
    let overdueCount = 0;
    let overdueMinor = 0n;
    const windows = {
      d7: { payMinor: 0n, receiveMinor: 0n, count: 0 },
      d30: { payMinor: 0n, receiveMinor: 0n, count: 0 },
      d60: { payMinor: 0n, receiveMinor: 0n, count: 0 },
    };
    const dayMs = 86_400_000;
    const daysFrom = (iso: string) =>
      Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / dayMs);
    const upcoming: {
      id: string;
      name: string;
      kind: string;
      dueOn: string;
      amountMinor: string;
      currency: string;
      inDays: number;
    }[] = [];
    for (const r of bills.rows) {
      const home = r.currency === a.currency;
      const amt = BigInt(r.amount);
      const pays = payKinds.has(r.kind);
      if (r.overdue) {
        if (pays && home) {
          overdueCount++;
          overdueMinor += amt;
          stillToPay += amt; // overdue is owed now, whichever month it fell in
        }
        continue;
      }
      const d = daysFrom(r.due_on);
      if (pays && home && r.due_on.slice(0, 7) === month) stillToPay += amt;
      for (const [key, limit] of [
        ["d7", 7],
        ["d30", 30],
        ["d60", 60],
      ] as const) {
        if (d > limit) continue;
        windows[key].count++;
        if (home) {
          if (pays) windows[key].payMinor += amt;
          else if (r.kind === "income") windows[key].receiveMinor += amt;
        }
      }
      upcoming.push({
        id: r.id,
        name: r.name,
        kind: r.kind,
        dueOn: r.due_on,
        amountMinor: r.amount,
        currency: r.currency,
        inDays: d,
      });
    }

    // left to spend. With budgets, it is what is left of them: the same figure the budgets screen adds up,
    // counting only spending in budgeted categories (what is spent outside them is reported beside it, not
    // taken off a budget it was never part of). Without budgets, it is what came in less what is spent
    // and what is still to pay.
    const basis: "budget" | "income" = budgetMonth.lines.length > 0 ? "budget" : "income";
    const sum = (f: (l: (typeof budgetMonth.lines)[number]) => string) =>
      budgetMonth.lines.reduce((t, l) => t + BigInt(f(l)), 0n);
    // optionally hold back what the household has promised to pay people this month
    const pendingPayableDue = BigInt(pend.rows.find((r) => r.direction === "payable")?.due ?? "0");
    const holdBack = a.settings.pendingInLeftToSpend ? pendingPayableDue : 0n;
    const envelope = basis === "budget" ? sum((l) => l.availableMinor) : received;
    const countedSpent = basis === "budget" ? sum((l) => l.spentMinor) : spent;
    const countedBills = basis === "budget" ? sum((l) => l.billsReservedMinor) : stillToPay;
    const outsideBudgets = basis === "budget" ? BigInt(budgetMonth.summary.unbudgetedSpentMinor) : 0n;
    // spending with no category is real money gone: with budgets it comes off what they leave (it belongs to no
    // budget yet, so it cannot sit inside one); without budgets it is already in "spent"
    const uncategorisedSpent = BigInt(budgetMonth.summary.uncategorisedSpentMinor);
    const leftToSpend =
      (basis === "budget" ? sum((l) => l.freeMinor) - uncategorisedSpent : received - spent - stillToPay) -
      holdBack;

    // purchases marked one-time stay out of every average and budget on purpose; say how much, so nothing hides

    // one set of rules for every place an insight is shown; the home screen shows the first few
    const insights = shared.insights.map(({ ask: _ask, ...rest }) => rest);

    const s = setup.rows[0];
    const counts = {
      accounts: Number(s?.accounts ?? 0),
      transactions: Number(s?.transactions ?? 0),
      budgets: Number(s?.budgets ?? 0),
      bills: Number(s?.bills ?? 0),
      goals: Number(s?.goals ?? 0),
      members: Number(s?.members ?? 0),
    };

    return {
      currency: a.currency,
      asOf: today,
      month,
      overview: {
        receivedMinor: received.toString(),
        // what counts against the budget (or against income when there is no budget) ...
        spentMinor: countedSpent.toString(),
        // ... and everything spent this month, with what fell outside the budgets
        totalSpentMinor: spent.toString(),
        outsideBudgetsMinor: outsideBudgets.toString(),
        uncategorisedSpentMinor: uncategorisedSpent.toString(),
        savedMinor: keptMinor.toString(),
        investedMinor: invested.toString(),
        loanPaymentsMinor: loanPayments.toString(),
        everydaySpentMinor: (spent - invested - loanPayments).toString(),
        stillToPayMinor: countedBills.toString(),
        // bills still to pay that belong to no budget: not taken off a budget, but money that has to go out
        oneTimeMinor: (oneTime.rows[0]?.n ?? "0").toString(),
        // last month up to the same day of the month, so a part-month is never set against a whole one
        compare: {
          receivedSameDaysMinor: (f?.pinc_same ?? "0").toString(),
          spentSameDaysMinor: (f?.pexp ?? "0").toString(),
          reliable: Number(today.slice(8, 10)) >= a.settings.insightMinDayOfMonth,
        },
        otherBillsToPayMinor: (basis === "budget" ? stillToPay - countedBills : 0n).toString(),
        pendingPayableDueMinor: holdBack.toString(),
        basis,
        envelopeMinor: envelope.toString(),
        leftToSpendMinor: leftToSpend.toString(),
        overdueCount,
        overdueMinor: overdueMinor.toString(),
      },
      comingUp: {
        windows: {
          d7: {
            ...windows.d7,
            payMinor: windows.d7.payMinor.toString(),
            receiveMinor: windows.d7.receiveMinor.toString(),
          },
          d30: {
            ...windows.d30,
            payMinor: windows.d30.payMinor.toString(),
            receiveMinor: windows.d30.receiveMinor.toString(),
          },
          d60: {
            ...windows.d60,
            payMinor: windows.d60.payMinor.toString(),
            receiveMinor: windows.d60.receiveMinor.toString(),
          },
        },
        items: upcoming.slice(0, 40),
      },
      insights: insights.slice(0, 6),
      pending: {
        receivableMinor: pend.rows.find((r) => r.direction === "receivable")?.outstanding ?? "0",
        payableMinor: pend.rows.find((r) => r.direction === "payable")?.outstanding ?? "0",
        count: pend.rows.reduce((n, r) => n + Number(r.n), 0),
        overdue: pend.rows.reduce((n, r) => n + Number(r.overdue), 0),
      },
      sinkingFunds: funds.rows.map((r) => ({
        id: r.id,
        name: r.name,
        targetMinor: r.target,
        savedMinor: r.saved,
        targetOn: r.target_on,
        percent: Math.min(100, pct(BigInt(r.saved), BigInt(r.target))),
      })),
      setup: {
        counts,
        steps: [
          { id: "account", done: counts.accounts > 0, title: "Add an account", link: "/accounts?new=1" },
          {
            id: "transactions",
            done: counts.transactions > 0,
            title: "Bring in transactions",
            link: "/import",
          },
          { id: "budget", done: counts.budgets > 0, title: "Set a budget", link: "/plan?tab=budget" },
          { id: "bill", done: counts.bills > 0, title: "Add a bill or subscription", link: "/bills" },
          { id: "goal", done: counts.goals > 0, title: "Set a goal", link: "/plan?tab=goals" },
          {
            id: "family",
            done: counts.members > 1,
            title: "Invite someone you share money with",
            link: "/settings",
            optional: true,
          },
        ],
      },
    };
  });
}
