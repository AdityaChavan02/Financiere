/**
 * The financial plan for the signed-in person: their own visible accounts, policies, goals and funds, run through
 * the planning engine in core over the chosen span, with the assumptions they have chosen.
 */
import {
  type AssetClass,
  applyTemplateAssumptions,
  buildPlan,
  DEFAULT_ASSUMPTIONS,
  evaluateGuardrails,
  HORIZONS,
  MAX_HORIZON_MONTHS,
  monthlyEquivalentMinor,
  normaliseAssumptions,
  PLAN_DISCLAIMER,
  type PlanInputs,
  potStatus,
  templateBlendedReturn,
  todayIn,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { activeTemplate, findTemplate } from "../plan-template-service.js";
import { SERIES_COLUMNS, type SeriesRow, scheduleOf } from "../recurring-service.js";
import { computeWealth } from "../wealth-service.js";

const Query = z.object({
  months: z.coerce.number().int().min(1).max(MAX_HORIZON_MONTHS).default(120),
  /** optional: try assumptions without saving them (a JSON object, URL-encoded) */
  assumptions: z.string().max(2000).optional(),
  /** look at the plan as another template would make it, without choosing it */
  template: z.string().max(64).optional(),
});

/** bigint-safe JSON: money leaves the server as strings. */
function wire<T>(v: T): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}

export async function planRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/api/plan", async (request) => {
    const a = requireAuth(request);
    const q = Query.parse(request.query);
    const today = todayIn(a.settings.timezone);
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

    const [flow, policies, people, willDocs, series, pots, funds, wealth] = await Promise.all([
      pool.query<{ month: string; income: string; expense: string }>(
        // what living costs: money put into investments is saving, not a cost of living, so it stays out of expense
        `SELECT to_char(l.posted_on,'YYYY-MM') AS month,
                COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0), 0)::text AS income,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0
                   AND t.kind <> 'investment_contribution'), 0)::text AS expense
           FROM analytics_lines l JOIN transactions t ON t.id = l.transaction_id
          WHERE l.household_id = $1 AND ($2::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($2::uuid)))
            AND l.posted_on >= date_trunc('month', $3::date) - make_interval(months => $4::int) AND l.posted_on <= $3::date
          GROUP BY 1 ORDER BY 1`,
        [h, u, today, a.settings.planBasisMonths],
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
          WHERE household_id = $1 AND title ILIKE '%will%' AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))`,
        [h, u],
      ),
      pool.query<SeriesRow>(
        `SELECT ${SERIES_COLUMNS} FROM recurring_series
          WHERE household_id = $1 AND status = 'active' AND kind = 'installment' AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))`,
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
            AND NOT EXISTS (SELECT 1 FROM goal_accounts ga WHERE ga.goal_id = g.id AND NOT ($2::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($2::uuid))))`,
        [h, u, today],
      ),
      pool.query<{ target: string; saved: string; target_on: string | null; currency: string }>(
        `SELECT f.target_minor::text AS target,
                COALESCE((SELECT sum(amount_minor) FROM sinking_contributions c WHERE c.fund_id = f.id), 0)::text AS saved,
                to_char(f.target_on,'YYYY-MM-DD') AS target_on, trim(f.currency) AS currency
           FROM sinking_funds f WHERE f.household_id = $1 AND f.status = 'active'`,
        [h],
      ),
      computeWealth(pool, {
        householdId: h,
        userId: u,
        currency: a.currency,
        today,
        fxLookbackDays: a.settings.fxLookbackDays,
      }),
    ]);

    // income and spending: the average of the last full months we have, else this month so far
    const thisMonth = today.slice(0, 7);
    const full = flow.rows.filter((r) => r.month !== thisMonth);
    const used = full.length > 0 ? full : flow.rows;
    const monthsUsed = Math.max(1, used.length);
    const sum = (f: (r: (typeof used)[number]) => string) => used.reduce((s, r) => s + BigInt(f(r)), 0n);
    const income = sum((r) => r.income) / BigInt(monthsUsed);
    const expense = sum((r) => r.expense) / BigInt(monthsUsed);

    // one calculation of what is held, shared with the dashboard so the two can never disagree
    const kindTotal = (k: string) => wealth.byKind.get(k) ?? 0n;
    const liquid = kindTotal("bank") + kindTotal("cash");
    // physical holdings plus invested accounts, each in the class it really belongs to (a PPF is debt, not
    // equity). A home you live in is not part of the pool that pays the bills, so owned real estate is
    // reported beside the plan instead of growing inside it.
    const holdingsByClass: Record<AssetClass, bigint> = { ...wealth.holdingsByClass };
    for (const c of Object.keys(holdingsByClass) as AssetClass[])
      holdingsByClass[c] += wealth.accountsByClass[c];
    const owed = (k: string) => (kindTotal(k) < 0n ? -kindTotal(k) : 0n);
    const liabilities = owed("loan") + owed("credit_card") + owed("other_liability");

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
      realEstateMinor: wealth.realEstateMinor,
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

    // the way of looking after money the person chose: its mix replaces the span-based one, and its guardrails
    // are checked against these same figures
    const chosen = await activeTemplate(pool, h, u);
    const looking =
      q.template && q.template !== chosen.id ? await findTemplate(pool, h, u, q.template) : null;
    const template = looking ?? chosen;
    // looking at another template: its settings are laid over the person's, so the figures are what choosing it would give
    const shown = looking ? applyTemplateAssumptions(assumptions, looking) : assumptions;
    const plan = buildPlan(inputs, shown, q.months, undefined, { target: template.allocation });
    return {
      template: {
        id: template.id,
        inUse: template.id === chosen.id,
        name: template.name,
        builtIn: template.builtIn,
        fixedMix: template.allocation !== null,
        expectedReturnPct: templateBlendedReturn(template, shown),
        guardrails: evaluateGuardrails(plan, template),
      },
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
        propertyAccountsExcluded: wealth.realEstateMinor > 0n,
        realEstateMinor: wealth.realEstateMinor.toString(),
        rateAsOf: wealth.rateAsOf,
      },
      assumptions: shown,
      defaults: DEFAULT_ASSUMPTIONS,
      disclaimer: PLAN_DISCLAIMER,
      plan: wire(plan),
    };
  });
}
