/**
 * The home screen's one question: "where do I stand this month?"
 *
 * Money overview (received, spent, saved, left to spend), what is coming up in the next 7, 30 and 60 days,
 * short plain-language insights each with the evidence behind it, and a setup checklist for new households.
 * Everything is computed from the viewer's own visible accounts, in the household currency.
 */
import { monthlyEquivalentMinor, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { SERIES_COLUMNS, type SeriesRow, scheduleOf } from "../recurring-service.js";

const Query = z.object({
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

type Tone = "good" | "watch" | "info";
interface Insight {
  id: string;
  tone: Tone;
  title: string;
  detail: string;
  /** What the statement rests on, so nothing is a black box. */
  evidence: string;
  link: string;
}

const pct = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 1000n) / whole) / 10 : 0);

export async function homeRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/api/home", async (request) => {
    const a = requireAuth(request);
    const { asOf } = Query.parse(request.query);
    const today = asOf ?? todayIn();
    const month = today.slice(0, 7);
    const h = a.householdId;
    const u = a.userId;

    const [flow, cats, budgets, bills, series, uncat, setup, goals, pend, funds] = await Promise.all([
      pool.query<{
        inc: string;
        exp: string;
        pinc: string;
        pexp: string;
        pexp_full: string;
        inv: string;
        loans: string;
      }>(
        `WITH m AS (SELECT date_trunc('month', $2::date)::date AS start)
         SELECT COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on >= m.start), 0)::text AS inc,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.start), 0)::text AS exp,
                COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on < m.start), 0)::text AS pinc,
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
            AND acct_visible(l.account_id, $3)`,
        [h, today, u],
      ),
      pool.query<{ name: string | null; cur: string; prev: string }>(
        `WITH m AS (SELECT date_trunc('month', $2::date)::date AS start)
         SELECT c.name,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.posted_on >= m.start), 0)::text AS cur,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.posted_on < m.start
                   AND l.posted_on <= LEAST((m.start - interval '1 month')::date + ($2::date - m.start), m.start - 1)), 0)::text AS prev
           FROM analytics_lines l CROSS JOIN m LEFT JOIN categories c ON c.id = l.category_id
          WHERE l.household_id = $1 AND l.amount_minor < 0 AND l.posted_on >= m.start - interval '1 month'
            AND l.posted_on <= $2::date AND acct_visible(l.account_id, $3)
          GROUP BY c.name`,
        [h, today, u],
      ),
      pool.query<{ name: string; budget: string; spent: string; kind: string }>(
        `SELECT c.name, b.amount_minor::text AS budget, COALESCE(s.spent, 0)::text AS spent, c.kind
           FROM budgets b JOIN categories c ON c.id = b.category_id
           LEFT JOIN (SELECT category_id, -sum(amount_minor) AS spent FROM analytics_lines
                       WHERE household_id = $1 AND amount_minor < 0 AND posted_on >= date_trunc('month', $2::date)
                         AND posted_on <= $2::date AND acct_visible(account_id, $3)
                       GROUP BY category_id) s ON s.category_id = b.category_id
          WHERE b.household_id = $1 AND b.month = $4 AND b.amount_minor > 0`,
        [h, today, u, month],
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
            AND acct_visible(s.account_id, $3)
          ORDER BY o.due_on, s.name`,
        [h, today, u],
      ),
      pool.query<SeriesRow>(
        `SELECT ${SERIES_COLUMNS} FROM recurring_series
          WHERE household_id = $1 AND status = 'active' AND kind = 'subscription' AND acct_visible(account_id, $2)`,
        [h, u],
      ),
      pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM transactions
          WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer AND NOT excluded AND NOT is_split
            AND acct_visible(account_id, $2)`,
        [h, u],
      ),
      pool.query<{
        accounts: string;
        transactions: string;
        budgets: string;
        bills: string;
        goals: string;
        members: string;
      }>(
        `SELECT (SELECT count(*) FROM accounts WHERE household_id = $1 AND acct_visible(id, $2) AND NOT archived)::text AS accounts,
                (SELECT count(*) FROM transactions WHERE household_id = $1 AND acct_visible(account_id, $2))::text AS transactions,
                (SELECT count(*) FROM budgets WHERE household_id = $1)::text AS budgets,
                (SELECT count(*) FROM recurring_series WHERE household_id = $1 AND status = 'active')::text AS bills,
                (SELECT count(*) FROM goals WHERE household_id = $1 AND state <> 'archived')::text AS goals,
                (SELECT count(*) FROM users WHERE household_id = $1 AND NOT disabled)::text AS members`,
        [h, u],
      ),
      pool.query<{ name: string; target_date: string; days: number }>(
        `SELECT g.name, to_char(g.target_date,'YYYY-MM-DD') AS target_date, (g.target_date - $2::date) AS days
           FROM goals g
          WHERE g.household_id = $1 AND g.state = 'active' AND g.target_date IS NOT NULL
            AND g.target_date >= $2::date
            AND NOT EXISTS (SELECT 1 FROM goal_accounts ga WHERE ga.goal_id = g.id AND NOT acct_visible(ga.account_id, $3))
          ORDER BY g.target_date LIMIT 1`,
        [h, today, u],
      ),
      pool.query<{ direction: string; outstanding: string; n: string; overdue: string }>(
        `SELECT i.direction,
                COALESCE(sum(i.amount_minor - COALESCE((SELECT sum(amount_minor) FROM pending_settlements s WHERE s.item_id = i.id), 0)), 0)::text AS outstanding,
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
    ]);

    const f = flow.rows[0];
    const received = BigInt(f?.inc ?? "0");
    const spent = BigInt(f?.exp ?? "0");
    const invested = BigInt(f?.inv ?? "0");
    const loanPayments = BigInt(f?.loans ?? "0");
    // what the household kept: money put into investments is saved, not spent
    const keptMinor = received - (spent - invested);
    const prevReceived = BigInt(f?.pinc ?? "0");
    const prevSpentSoFar = BigInt(f?.pexp ?? "0");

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

    // left to spend: the budget when there is one, otherwise what came in, less what is already spoken for
    const expenseBudgets = budgets.rows.filter((b) => b.kind === "expense");
    const budgetTotal = expenseBudgets.reduce((s, b) => s + BigInt(b.budget), 0n);
    const basis: "budget" | "income" = budgetTotal > 0n ? "budget" : "income";
    const envelope = basis === "budget" ? budgetTotal : received;
    const leftToSpend = envelope - spent - stillToPay;

    // ------------------------------------------------------------ insights
    const insights: Insight[] = [];
    const spentCount = cats.rows.length;
    if (received > 0n && spentCount > 0) {
      const kept = keptMinor;
      const rate = pct(kept > 0n ? kept : 0n, received);
      insights.push(
        kept >= 0n
          ? {
              id: "savings-rate",
              tone: rate >= 20 ? "good" : "info",
              title: `You have kept ${rate.toFixed(0)}% of what came in this month`,
              detail:
                prevReceived > 0n
                  ? `Last month you received ${prevReceived > received ? "more" : "less"} in total, so compare the end of the month.`
                  : "Transfers between your own accounts are not counted.",
              evidence: "Money in and out this month, excluding transfers and excluded entries.",
              link: "/reports",
            }
          : {
              id: "overspending",
              tone: "watch",
              title: "You have spent more than came in this month",
              detail: "This can be normal after a large payment. Check where it went.",
              evidence: "Money in and out this month, excluding transfers and excluded entries.",
              link: "/transactions",
            },
      );
    }
    if (prevSpentSoFar > 0n && spent > 0n) {
      const change = ((Number(spent) - Number(prevSpentSoFar)) / Number(prevSpentSoFar)) * 100;
      if (Math.abs(change) >= 10)
        insights.push({
          id: "spend-vs-last",
          tone: change > 0 ? "watch" : "good",
          title:
            change > 0
              ? `Spending is ${change.toFixed(0)}% higher than at this point last month`
              : `Spending is ${Math.abs(change).toFixed(0)}% lower than at this point last month`,
          detail: "Compared over the same number of days, so a short month is not unfair.",
          evidence: "Same days of this month and last month, excluding transfers.",
          link: "/reports",
        });
    }
    let bigRise: { name: string; cur: bigint; prev: bigint } | null = null;
    for (const c of cats.rows) {
      const cur = BigInt(c.cur);
      const prev = BigInt(c.prev);
      if (!c.name || prev <= 0n || cur <= (prev * 125n) / 100n) continue;
      if (cur - prev < spent / 10n) continue;
      if (!bigRise || cur - prev > bigRise.cur - bigRise.prev) bigRise = { name: c.name, cur, prev };
    }
    if (bigRise)
      insights.push({
        id: `category-${bigRise.name}`,
        tone: "watch",
        title: `${bigRise.name} is the biggest increase`,
        detail: `About ${pct(bigRise.cur - bigRise.prev, bigRise.prev).toFixed(0)}% more than at this point last month.`,
        evidence: `${bigRise.name}: this month so far against the same days last month.`,
        link: "/transactions",
      });
    const over = expenseBudgets.filter((b) => BigInt(b.spent) > BigInt(b.budget));
    if (over.length > 0)
      insights.push({
        id: "budget-over",
        tone: "watch",
        title:
          over.length === 1
            ? `${over[0]?.name} is over its budget`
            : `${over.length} categories are over budget`,
        detail: over
          .slice(0, 3)
          .map((o) => o.name)
          .join(", "),
        evidence: "This month's spending against the budget you set for each category.",
        link: "/plan?tab=budget",
      });
    if (overdueCount > 0)
      insights.push({
        id: "overdue",
        tone: "watch",
        title: `${overdueCount} ${overdueCount === 1 ? "bill is" : "bills are"} overdue`,
        detail: "Pay them, or mark them paid or skipped so they stop showing up.",
        evidence: "Scheduled payments past their due date and grace period.",
        link: "/bills",
      });
    const subs = series.rows.filter((s) => s.currency === a.currency);
    if (subs.length > 0) {
      const monthly = subs.reduce(
        (s, x) => s + monthlyEquivalentMinor(BigInt(x.amount_minor), scheduleOf(x)),
        0n,
      );
      insights.push({
        id: "subscriptions",
        tone: "info",
        title: `${subs.length} subscription${subs.length === 1 ? "" : "s"} cost about ${a.currency} ${(Number(monthly) / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })} a month`,
        detail: "Worth a look for anything you no longer use.",
        evidence: "Your active subscriptions, each converted to a monthly amount.",
        link: "/bills",
      });
    }
    const uncategorised = Number(uncat.rows[0]?.n ?? 0);
    if (uncategorised > 0)
      insights.push({
        id: "uncategorised",
        tone: "info",
        title: `${uncategorised} transaction${uncategorised === 1 ? " needs" : "s need"} a category`,
        detail: "Reports and budgets get more accurate with every one you sort.",
        evidence: "Transactions with no category that are not transfers.",
        link: "/transactions?category=none",
      });
    const goal = goals.rows[0];
    if (goal && goal.days <= 60)
      insights.push({
        id: "goal-date",
        tone: "info",
        title: `${goal.name} is due in ${goal.days} day${goal.days === 1 ? "" : "s"}`,
        detail: "Check that the money set aside is on track.",
        evidence: `Goal target date ${goal.target_date}.`,
        link: "/plan?tab=goals",
      });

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
        spentMinor: spent.toString(),
        savedMinor: keptMinor.toString(),
        investedMinor: invested.toString(),
        loanPaymentsMinor: loanPayments.toString(),
        everydaySpentMinor: (spent - invested - loanPayments).toString(),
        stillToPayMinor: stillToPay.toString(),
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
