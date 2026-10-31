/**
 * The home screen's one question: "where do I stand this month?"
 *
 * Money overview (received, spent, saved, left to spend), what is coming up in the next 7, 30 and 60 days,
 * short plain-language insights each with the evidence behind it, and a setup checklist for new households.
 * Everything is computed from the viewer's own visible accounts, in the household currency.
 */
import { keptMinor, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { computeBudgetMonth } from "../budget-service.js";
import { dataQuality } from "../data-quality.js";
import { dueItems, PAY_KINDS } from "../due-service.js";
import { FLOW_ROLLUP_FROM, rebuildAnalyticsRollup, refreshAnalyticsRollup, rollupFlow } from "../flow-sql.js";
import { computeInsights } from "../insights-service.js";

const Query = z.object({
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const onePerKind = <T extends { kind: string }>(list: T[]): T[] => {
  const seen = new Set<string>();
  return list.filter((i) => {
    if (seen.has(i.kind)) return false;
    seen.add(i.kind);
    return true;
  });
};

const pct = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 1000n) / whole) / 10 : 0);

/**
 * The lowest the bank and cash balance gets in the next `days` days if every bill is paid and every expected income arrives on
 * its day. On one day payments come before income (the careful order), so a tight day is never hidden. Today counts as a point.
 */
export function lowestPoint(
  startMinor: bigint,
  moves: readonly { on: string; delta: bigint }[],
  today: string,
  days: number,
): { lowestMinor: string; lowestOn: string } {
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + days);
  const last = end.toISOString().slice(0, 10);
  const inWindow = moves
    .filter((m) => m.on <= last)
    .sort((x, y) => (x.on < y.on ? -1 : x.on > y.on ? 1 : x.delta < y.delta ? -1 : x.delta > y.delta ? 1 : 0));
  let running = startMinor;
  let lowest = startMinor;
  let lowestOn = today;
  for (const m of inWindow) {
    running += m.delta;
    if (running < lowest) {
      lowest = running;
      lowestOn = m.on < today ? today : m.on;
    }
  }
  return { lowestMinor: lowest.toString(), lowestOn };
}

export async function homeRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  /** Refills the stored rollup from the live data. Normally unnecessary (writes keep it right); this is the repair. */
  app.post("/api/analytics/rebuild", async (request) => {
    const a = requireWriter(request);
    await rebuildAnalyticsRollup(pool, a.householdId);
    const n = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM analytics_rollup WHERE household_id = $1", [a.householdId]);
    return { ok: true, lines: n.rows[0]?.n ?? 0 };
  });

  app.get("/api/home", async (request) => {
    const a = requireAuth(request);
    const { asOf } = Query.parse(request.query);
    const today = asOf ?? todayIn(a.settings.timezone);
    const month = today.slice(0, 7);
    const h = a.householdId;
    const u = a.userId;

    // the same measures everywhere (packages/core definitions.ts): this month, last month, last month up to the same day
    const cur = rollupFlow("l.posted_on >= m.start");
    const prev = rollupFlow("l.posted_on < m.start");
    const sameDays = rollupFlow(
      "l.posted_on < m.start AND l.posted_on <= LEAST((m.start - interval '1 month')::date + ($2::date - m.start), m.start - 1)",
    );

    await refreshAnalyticsRollup(pool, h);

    // every read starts now, together: the screen waits for the slowest one, not for the sum of them all
    const [flowRows, bills, setup, pend, funds, budgetMonth, shared, oneTime, cash] = await Promise.all([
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
         SELECT ${cur.income}::text AS inc,
                ${cur.spent}::text AS exp,
                ${prev.income}::text AS pinc,
                ${sameDays.income}::text AS pinc_same,
                ${sameDays.spent}::text AS pexp,
                ${prev.spent}::text AS pexp_full,
                ${cur.invested}::text AS inv,
                ${cur.loans}::text AS loans
           FROM ${FLOW_ROLLUP_FROM}, m
          WHERE l.household_id = $1 AND l.posted_on >= m.start - interval '1 month' AND l.posted_on <= $2::date
            AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))`,
        [h, today, u],
      ),
      // the one definition of due, overdue and looks-paid (due-service.ts), shared with the bell and the insights
      dueItems(pool, { householdId: h, userId: u }, today, 90),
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
      // what sits in bank and cash accounts now, to say what is left after what is coming up
      pool.query<{ liquid: string }>(
        `SELECT COALESCE(sum(b.balance_minor), 0)::text AS liquid
           FROM accounts a JOIN account_balances b ON b.account_id = a.id
          WHERE a.household_id = $1 AND a.kind IN ('bank','cash') AND NOT a.archived AND NOT a.exclude_from_reports
            AND ($2::uuid IS NULL OR a.id IN (SELECT visible_accounts($2::uuid))) AND trim(a.currency) = $3`,
        [h, u, a.currency],
      ),
    ]);

    const f = flowRows.rows[0];
    const received = BigInt(f?.inc ?? "0");
    const spent = BigInt(f?.exp ?? "0");
    const invested = BigInt(f?.inv ?? "0");
    const loanPayments = BigInt(f?.loans ?? "0");
    // what the household kept: money put into investments is saved, not spent
    const kept = keptMinor({ incomeMinor: received, spentMinor: spent, investedMinor: invested });

    // bills, subscriptions and instalments still to pay this month (what "left to spend" must hold back)
    let stillToPay = 0n;
    let overdueCount = 0;
    let overdueMinor = 0n;
    const windows = {
      // `count` is every item; `otherCurrency` of them are in another currency and are left out of the sums
      d7: { payMinor: 0n, receiveMinor: 0n, count: 0, otherCurrency: 0 },
      d30: { payMinor: 0n, receiveMinor: 0n, count: 0, otherCurrency: 0 },
      d60: { payMinor: 0n, receiveMinor: 0n, count: 0, otherCurrency: 0 },
      d90: { payMinor: 0n, receiveMinor: 0n, count: 0, otherCurrency: 0 },
    };
    // what each bill and expected income does to bank and cash on its day, to find the lowest point ahead
    const moves: { on: string; delta: bigint }[] = [];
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
    for (const r of bills) {
      const home = r.currency === a.currency;
      const amt = BigInt(r.amountMinor);
      const pays = PAY_KINDS.has(r.kind);
      if (r.overdue) {
        if (pays && home) {
          // a payment that merely looks like it was found is asked about, not called late; the money still counts as owed
          if (r.looksPaidMinor === null) {
            overdueCount++;
            overdueMinor += amt;
          }
          stillToPay += amt; // overdue is owed now, whichever month it fell in
          moves.push({ on: today, delta: -amt });
        }
        continue;
      }
      const d = daysFrom(r.dueOn);
      if (home && d <= 90) {
        if (pays) moves.push({ on: r.dueOn, delta: -amt });
        else if (r.kind === "income") moves.push({ on: r.dueOn, delta: amt });
      }
      if (pays && home && r.dueOn.slice(0, 7) === month) stillToPay += amt;
      for (const [key, limit] of [
        ["d7", 7],
        ["d30", 30],
        ["d60", 60],
        ["d90", 90],
      ] as const) {
        if (d > limit) continue;
        windows[key].count++;
        if (!home) windows[key].otherCurrency++;
        if (home) {
          if (pays) windows[key].payMinor += amt;
          else if (r.kind === "income") windows[key].receiveMinor += amt;
        }
      }
      upcoming.push({
        id: r.id,
        name: r.name,
        kind: r.kind,
        dueOn: r.dueOn,
        amountMinor: r.amountMinor,
        currency: r.currency,
        inDays: d,
      });
    }

    // left to spend. With budgets, it is what is left of them (the figure the budgets screen adds up) less
    // everything spent outside them: money that has no budget is still money gone, so rent with no Rent budget
    // cannot leave this showing a comfortable figure. Without budgets, it is what came in less what is spent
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
    // with no category at all (reported on its own, and already part of the outside-budgets total)
    const uncategorisedSpent = BigInt(budgetMonth.summary.uncategorisedSpentMinor);
    const leftToSpend =
      (basis === "budget" ? sum((l) => l.freeMinor) - outsideBudgets : received - spent - stillToPay) -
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
        savedMinor: kept.toString(),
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
        // the household's own idea of a good saving rate, so no screen hard-codes one
        goodSavingRatePct: a.settings.goodSavingRatePct,
        basis,
        envelopeMinor: envelope.toString(),
        leftToSpendMinor: leftToSpend.toString(),
        overdueCount,
        overdueMinor: overdueMinor.toString(),
      },
      comingUp: {
        windows: Object.fromEntries(
          (["d7", "d30", "d60", "d90"] as const).map((key) => [
            key,
            {
              ...windows[key],
              payMinor: windows[key].payMinor.toString(),
              receiveMinor: windows[key].receiveMinor.toString(),
              ...lowestPoint(BigInt(cash.rows[0]?.liquid ?? "0"), moves, today, { d7: 7, d30: 30, d60: 60, d90: 90 }[key]),
              // what would be left in bank and cash after these, if everything arrives and is paid as set up
              projectedMinor: (
                BigInt(cash.rows[0]?.liquid ?? "0") -
                windows[key].payMinor +
                windows[key].receiveMinor
              ).toString(),
            },
          ]),
        ),
        items: upcoming.slice(0, 40),
      },
      // at most one card of each of the six kinds, so no single worry crowds the rest out
      insights: onePerKind(insights).slice(0, 6),
      dataQuality: await dataQuality(pool, { householdId: h, userId: u }, today),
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
