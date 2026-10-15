/**
 * The financial plan for the signed-in person: their own visible accounts, policies, goals and funds, run through
 * the planning engine in core over the chosen span, with the assumptions they have chosen.
 */
import {
  type AssetClass,
  buildPlan,
  DEFAULT_ASSUMPTIONS,
  HORIZONS,
  MAX_HORIZON_MONTHS,
  monthlyEquivalentMinor,
  normaliseAssumptions,
  PLAN_DISCLAIMER,
  type PlanInputs,
  potStatus,
  todayIn,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { SERIES_COLUMNS, type SeriesRow, scheduleOf } from "../recurring-service.js";

const Query = z.object({
  months: z.coerce.number().int().min(1).max(MAX_HORIZON_MONTHS).default(120),
  /** optional: try assumptions without saving them (a JSON object, URL-encoded) */
  assumptions: z.string().max(2000).optional(),
});

/** bigint-safe JSON: money leaves the server as strings. */
function wire<T>(v: T): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}

const HOLDING_CLASS: Record<string, AssetClass | null> = {
  gold: "gold",
  jewellery: "gold",
  sgb: "gold",
  silver: "silver",
  bond: "debt",
  fd: "debt",
  rd: "debt",
  other: null,
};

export async function planRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/api/plan", async (request) => {
    const a = requireAuth(request);
    const q = Query.parse(request.query);
    const today = todayIn();
    const h = a.householdId;
    const u = a.userId;

    const saved = await pool.query<{ value: unknown }>(
      "SELECT value FROM user_preferences WHERE user_id = $1 AND key = 'plan.assumptions'",
      [u],
    );
    let tryOut: unknown;
    try {
      tryOut = q.assumptions ? JSON.parse(q.assumptions) : undefined;
    } catch {
      tryOut = undefined;
    }
    const assumptions = normaliseAssumptions(tryOut ?? saved.rows[0]?.value ?? DEFAULT_ASSUMPTIONS);

    const horizonEnd = new Date(`${today}T00:00:00Z`);
    horizonEnd.setUTCMonth(horizonEnd.getUTCMonth() + q.months);
    const horizonIso = horizonEnd.toISOString().slice(0, 10);

    const [flow, balances, policies, people, willDocs, series, pots, funds] = await Promise.all([
      pool.query<{ month: string; income: string; expense: string }>(
        `SELECT to_char(posted_on,'YYYY-MM') AS month,
                COALESCE(sum(amount_minor) FILTER (WHERE amount_minor > 0), 0)::text AS income,
                COALESCE(-sum(amount_minor) FILTER (WHERE amount_minor < 0), 0)::text AS expense
           FROM analytics_lines
          WHERE household_id = $1 AND acct_visible(account_id, $2)
            AND posted_on >= date_trunc('month', $3::date) - interval '3 months' AND posted_on <= $3::date
          GROUP BY 1 ORDER BY 1`,
        [h, u, today],
      ),
      pool.query<{ kind: string; balance: string }>(
        `SELECT a.kind, sum(b.balance_minor)::text AS balance
           FROM accounts a JOIN account_balances b ON b.account_id = a.id
          WHERE a.household_id = $1 AND NOT a.archived AND NOT a.exclude_from_reports
            AND acct_visible(a.id, $2) AND trim(a.currency) = $3
          GROUP BY a.kind`,
        [h, u, a.currency],
      ),
      pool.query<{ kind: string; cover: string; nominee: string; status: string; currency: string }>(
        `SELECT kind, COALESCE(cover_minor, 0)::text AS cover, nominee, status, trim(currency) AS currency
           FROM policies WHERE household_id = $1 AND status = 'active'`,
        [h],
      ),
      pool.query<{ relationship: string; dob: string | null }>(
        `SELECT relationship, to_char(dob,'YYYY-MM-DD') AS dob FROM people WHERE household_id = $1 AND active`,
        [h],
      ),
      pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM documents
          WHERE household_id = $1 AND title ILIKE '%will%' AND acct_visible(account_id, $2)`,
        [h, u],
      ),
      pool.query<SeriesRow>(
        `SELECT ${SERIES_COLUMNS} FROM recurring_series
          WHERE household_id = $1 AND status = 'active' AND kind = 'installment' AND acct_visible(account_id, $2)`,
        [h, u],
      ),
      pool.query<{
        target: string;
        saved: string;
        added90: string;
        target_date: string | null;
        currency: string;
      }>(
        `SELECT p.target_minor::text AS target,
                COALESCE((SELECT sum(amount_minor) FROM goal_pot_entries e WHERE e.pot_id = p.id), 0)::text AS saved,
                COALESCE((SELECT sum(amount_minor) FROM goal_pot_entries e
                           WHERE e.pot_id = p.id AND e.on_date > $3::date - 90), 0)::text AS added90,
                to_char(p.target_date,'YYYY-MM-DD') AS target_date, trim(g.currency) AS currency
           FROM goal_pots p JOIN goals g ON g.id = p.goal_id
          WHERE p.household_id = $1
            AND NOT EXISTS (SELECT 1 FROM goal_accounts ga WHERE ga.goal_id = g.id AND NOT acct_visible(ga.account_id, $2))`,
        [h, u, today],
      ),
      pool.query<{ target: string; saved: string; target_on: string | null; currency: string }>(
        `SELECT f.target_minor::text AS target,
                COALESCE((SELECT sum(amount_minor) FROM sinking_contributions c WHERE c.fund_id = f.id), 0)::text AS saved,
                to_char(f.target_on,'YYYY-MM-DD') AS target_on, trim(f.currency) AS currency
           FROM sinking_funds f WHERE f.household_id = $1 AND f.status = 'active'`,
        [h],
      ),
    ]);

    // income and spending: the average of the last full months we have, else this month so far
    const thisMonth = today.slice(0, 7);
    const full = flow.rows.filter((r) => r.month !== thisMonth);
    const used = full.length > 0 ? full : flow.rows;
    const monthsUsed = Math.max(1, used.length);
    const sum = (f: (r: (typeof used)[number]) => string) => used.reduce((s, r) => s + BigInt(f(r)), 0n);
    const income = sum((r) => r.income) / BigInt(monthsUsed);
    const expense = sum((r) => r.expense) / BigInt(monthsUsed);

    const bal = new Map<string, bigint>();
    for (const r of balances.rows) bal.set(r.kind, BigInt(r.balance));
    const liquid = (bal.get("bank") ?? 0n) + (bal.get("cash") ?? 0n);
    const holdingsByClass: Record<AssetClass, bigint> = {
      cash: 0n,
      debt: 0n,
      gold: 0n,
      silver: 0n,
      equity: 0n,
      property: 0n,
    };
    holdingsByClass.equity += bal.get("investment") ?? 0n;
    const liabilities =
      -((bal.get("loan") ?? 0n) < 0n ? (bal.get("loan") as bigint) : 0n) -
      ((bal.get("credit_card") ?? 0n) < 0n ? (bal.get("credit_card") as bigint) : 0n);

    // physical holdings valued at the latest daily rate
    const rates = await pool.query<{ rate_key: string; rate_minor: string }>(
      `SELECT DISTINCT ON (rate_key) rate_key, rate_minor::text FROM holding_rates
        WHERE household_id = $1 AND on_date <= $2::date ORDER BY rate_key, on_date DESC`,
      [h, today],
    );
    const rateBy = new Map(rates.rows.map((r) => [r.rate_key, BigInt(r.rate_minor)]));
    const hold = await pool.query<{
      kind: string;
      qty: string;
      rate_key: string;
      unit_rate: string | null;
      currency: string;
    }>(
      `SELECT kind, quantity_milli::text AS qty, rate_key, unit_rate_minor::text AS unit_rate, trim(currency) AS currency
         FROM holdings WHERE household_id = $1 AND status IN ('held','pledged')`,
      [h],
    );
    for (const r of hold.rows) {
      const cls = HOLDING_CLASS[r.kind];
      if (!cls || r.currency !== a.currency) continue;
      const rate = rateBy.get(r.rate_key) ?? (r.unit_rate ? BigInt(r.unit_rate) : null);
      if (rate === null) continue;
      holdingsByClass[cls] += (BigInt(r.qty) * rate + 500n) / 1000n;
    }

    // cover, nominees and dependants
    let term = 0n;
    let health = 0n;
    let noNominee = 0;
    for (const p of policies.rows) {
      if (p.currency !== a.currency) continue;
      if (p.kind === "term" || p.kind === "life") term += BigInt(p.cover);
      if (p.kind === "health") health += BigInt(p.cover);
      if (p.nominee.trim() === "") noNominee++;
    }
    const dependants = people.rows.filter((p) => p.relationship !== "self").length;

    let debtService = 0n;
    for (const s of series.rows)
      if (s.currency === a.currency)
        debtService += monthlyEquivalentMinor(BigInt(s.amount_minor), scheduleOf(s));

    // pots and funds: what is asked for each month beyond the pace, and what falls due in the span
    let extra = 0n;
    let due = 0n;
    for (const p of pots.rows) {
      if (p.currency !== a.currency) continue;
      const st = potStatus(
        {
          targetMinor: BigInt(p.target),
          savedMinor: BigInt(p.saved),
          targetDate: p.target_date,
          addedLast90Minor: BigInt(p.added90),
        },
        today,
      );
      extra += st.extraPerMonthMinor;
      if (p.target_date && p.target_date <= horizonIso) due += st.remainingMinor;
    }
    for (const f of funds.rows) {
      if (f.currency !== a.currency || !f.target_on || f.target_on > horizonIso) continue;
      const left = BigInt(f.target) - BigInt(f.saved);
      if (left > 0n) due += left;
    }

    const inputs: PlanInputs = {
      monthlyIncomeMinor: income,
      monthlyExpenseMinor: expense,
      liquidMinor: liquid > 0n ? liquid : 0n,
      holdingsByClass,
      liabilitiesMinor: liabilities,
      monthlyDebtServiceMinor: debtService,
      termCoverMinor: term,
      healthCoverMinor: health,
      activePolicies: policies.rows.length,
      policiesWithoutNominee: noNominee,
      dependants,
      hasWill: Number(willDocs.rows[0]?.n ?? 0) > 0,
      goalsExtraPerMonthMinor: extra,
      goalsDueInHorizonMinor: due,
    };

    const plan = buildPlan(inputs, assumptions, q.months);
    return {
      currency: a.currency,
      asOf: today,
      horizons: HORIZONS,
      basedOn: {
        months: monthsUsed,
        monthsLabel:
          full.length > 0
            ? `the last ${monthsUsed} full month${monthsUsed === 1 ? "" : "s"}`
            : "this month so far",
        dependants,
        propertyAccountsExcluded: (bal.get("property") ?? 0n) > 0n,
      },
      assumptions,
      defaults: DEFAULT_ASSUMPTIONS,
      disclaimer: PLAN_DISCLAIMER,
      plan: wire(plan),
    };
  });
}
