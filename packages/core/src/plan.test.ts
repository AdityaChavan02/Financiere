import { describe, expect, it } from "vitest";
import {
  ASSET_CLASSES,
  buildPlan,
  DEFAULT_ASSUMPTIONS,
  HORIZONS,
  normaliseAssumptions,
  type PlanInputs,
  targetAllocation,
} from "./plan.js";

const none = { cash: 0n, debt: 0n, gold: 0n, silver: 0n, equity: 0n, property: 0n };

const base: PlanInputs = {
  monthlyIncomeMinor: 10_000_000n, // 1,00,000.00 a month
  monthlyExpenseMinor: 6_000_000n,
  liquidMinor: 18_000_000n,
  holdingsByClass: {
    cash: 0n,
    debt: 5_000_000n,
    gold: 2_000_000n,
    silver: 0n,
    equity: 3_000_000n,
    property: 0n,
  },
  liabilitiesMinor: 0n,
  monthlyDebtServiceMinor: 1_000_000n,
  termCoverMinor: 0n,
  healthCoverMinor: 0n,
  activePolicies: 2,
  policiesWithoutNominee: 1,
  dependants: 3,
  hasWill: false,
  goalsExtraPerMonthMinor: 0n,
  goalsDueInHorizonMinor: 0n,
};

describe("targetAllocation", () => {
  it("always adds up to 100 and never goes negative, for every span and profile", () => {
    for (const h of HORIZONS)
      for (const p of ["conservative", "balanced", "growth"] as const) {
        const a = targetAllocation(h.months, p);
        expect(
          ASSET_CLASSES.reduce((s, c) => s + a[c], 0),
          `${h.id} ${p}`,
        ).toBe(100);
        for (const c of ASSET_CLASSES) expect(a[c], `${h.id} ${p} ${c}`).toBeGreaterThanOrEqual(0);
      }
  });

  it("keeps short spans in cash and gives more to equity the longer the span and the bolder the profile", () => {
    expect(targetAllocation(3, "balanced").equity).toBe(0);
    expect(targetAllocation(3, "balanced").cash).toBeGreaterThanOrEqual(80);
    const e = (m: number, p: "conservative" | "balanced" | "growth") => targetAllocation(m, p).equity;
    expect(e(60, "balanced")).toBeGreaterThan(e(36, "balanced"));
    expect(e(240, "balanced")).toBeGreaterThan(e(60, "balanced"));
    expect(e(240, "growth")).toBeGreaterThan(e(240, "balanced"));
    expect(e(240, "conservative")).toBeLessThan(e(240, "balanced"));
  });
});

describe("buildPlan projection", () => {
  it("matches the annuity formula for a level monthly saving", () => {
    const inputs: PlanInputs = { ...base, liquidMinor: 0n, holdingsByClass: none };
    const a = {
      ...DEFAULT_ASSUMPTIONS,
      incomeGrowthPct: 0,
      returns: { cash: 12, debt: 12, gold: 12, silver: 12, equity: 12, property: 12 },
    };
    const plan = buildPlan(inputs, a, 12);
    const r = 1.12 ** (1 / 12) - 1;
    const saving = 4_000_000; // income less spending
    const expected = saving * (((1 + r) ** 12 - 1) / r);
    expect(Number(plan.atHorizon.nominalMinor)).toBeGreaterThan(expected * 0.999);
    expect(Number(plan.atHorizon.nominalMinor)).toBeLessThan(expected * 1.001);
    expect(plan.atHorizon.contributedMinor).toBe(48_000_000n);
  });

  it("real value is below nominal by the inflation of the span", () => {
    const plan = buildPlan(base, DEFAULT_ASSUMPTIONS, 120);
    const ratio = Number(plan.atHorizon.realMinor) / Number(plan.atHorizon.nominalMinor);
    expect(ratio).toBeCloseTo(1 / 1.06 ** 10, 2);
  });

  it("a longer span ends higher, and the series starts at today's pot", () => {
    const short = buildPlan(base, DEFAULT_ASSUMPTIONS, 60);
    const long = buildPlan(base, DEFAULT_ASSUMPTIONS, 240);
    expect(long.atHorizon.nominalMinor).toBeGreaterThan(short.atHorizon.nominalMinor);
    expect(long.projection[0]?.month).toBe(0);
    expect(long.projection.at(-1)?.month).toBe(240);
  });

  it("clamps the span to 75 years", () => {
    expect(buildPlan(base, DEFAULT_ASSUMPTIONS, 5000).horizonMonths).toBe(900);
  });
});

describe("buildPlan independence", () => {
  it("sizes the number from spending and the withdrawal rate", () => {
    const plan = buildPlan(base, DEFAULT_ASSUMPTIONS, 120);
    expect(Number(plan.independence.numberTodayMinor)).toBeCloseTo((6_000_000 * 12) / 0.035, -3);
    expect(Number(plan.independence.numberAtHorizonMinor)).toBeCloseTo(
      Number(plan.independence.numberTodayMinor) * 1.06 ** 10,
      -3,
    );
  });

  it("the monthly amount it asks for lands on the target when saved", () => {
    const first = buildPlan(base, DEFAULT_ASSUMPTIONS, 180);
    const need = first.independence.monthlyNeededMinor;
    const again = buildPlan(
      { ...base, monthlyIncomeMinor: base.monthlyExpenseMinor + need },
      DEFAULT_ASSUMPTIONS,
      180,
    );
    expect(again.independence.progressPct).toBeGreaterThan(98);
    expect(again.independence.progressPct).toBeLessThan(102);
  });

  it("reports years to independence at the current pace, or none within 75 years", () => {
    const rich = buildPlan(
      { ...base, holdingsByClass: { ...base.holdingsByClass, equity: 3_000_000_000n } },
      DEFAULT_ASSUMPTIONS,
      120,
    );
    expect(rich.independence.yearsAtCurrentPace).toBe(0);
    const stuck = buildPlan(
      { ...base, monthlyIncomeMinor: 6_000_000n, holdingsByClass: none, liquidMinor: 0n },
      DEFAULT_ASSUMPTIONS,
      120,
    );
    expect(stuck.independence.yearsAtCurrentPace).toBeNull();
  });
});

describe("buildPlan protection and steps", () => {
  it("flags the gaps and puts the emergency fund first", () => {
    const plan = buildPlan({ ...base, liquidMinor: 6_000_000n }, DEFAULT_ASSUMPTIONS, 120);
    const by = new Map(plan.protection.map((c) => [c.id, c]));
    expect(by.get("emergency")?.status).toBe("gap");
    expect(by.get("term")?.status).toBe("gap");
    expect(by.get("health")?.status).toBe("gap");
    expect(by.get("nominees")?.status).toBe("gap");
    expect(by.get("will")?.status).toBe("gap");
    expect(plan.steps[0]?.id).toBe("emergency");
  });

  it("says ok when the cover is there", () => {
    const plan = buildPlan(
      {
        ...base,
        liquidMinor: 60_000_000n,
        termCoverMinor: 1_500_000_000n,
        healthCoverMinor: 100_000_000n,
        policiesWithoutNominee: 0,
        hasWill: true,
        monthlyDebtServiceMinor: 500_000n,
      },
      DEFAULT_ASSUMPTIONS,
      120,
    );
    for (const c of plan.protection) expect(c.status, c.id).toBe("ok");
    expect(plan.steps.find((s) => s.id === "emergency")).toBeUndefined();
  });

  it("does not divide by zero for an empty household", () => {
    const empty: PlanInputs = {
      ...base,
      monthlyIncomeMinor: 0n,
      monthlyExpenseMinor: 0n,
      liquidMinor: 0n,
      holdingsByClass: none,
      monthlyDebtServiceMinor: 0n,
    };
    const plan = buildPlan(empty, DEFAULT_ASSUMPTIONS, 60);
    expect(plan.atHorizon.nominalMinor).toBe(0n);
    expect(plan.independence.numberTodayMinor).toBe(0n);
    expect(plan.today.savingsRatePct).toBeNull();
  });

  it("shows what falls due inside a short span against what can be saved", () => {
    const plan = buildPlan({ ...base, goalsDueInHorizonMinor: 30_000_000n }, DEFAULT_ASSUMPTIONS, 3);
    expect(plan.dueInHorizon.canSaveMinor).toBe(12_000_000n);
    expect(plan.dueInHorizon.gapMinor).toBe(18_000_000n);
    expect(plan.steps.some((s) => s.id === "due")).toBe(true);
  });
});

describe("the plan from the mix actually held", () => {
  const held = {
    monthlyIncomeMinor: 10_000_000n,
    monthlyExpenseMinor: 6_000_000n,
    liquidMinor: 36_000_000n,
    holdingsByClass: {
      cash: 0n,
      debt: 5_000_000n,
      gold: 2_000_000n,
      silver: 0n,
      equity: 3_000_000n,
      property: 0n,
    },
    liabilitiesMinor: 0n,
    monthlyDebtServiceMinor: 0n,
    termCoverMinor: 0n,
    healthCoverMinor: 0n,
    activePolicies: 0,
    policiesWithoutNominee: 0,
    dependants: 0,
    hasWill: false,
    goalsExtraPerMonthMinor: 0n,
    goalsDueInHorizonMinor: 0n,
  };
  it("grows what is held at the return of that mix, with a low and a high either side of the middle", () => {
    const p = buildPlan(held, DEFAULT_ASSUMPTIONS, 120);
    const h = p.heldMix;
    expect(h).not.toBeNull();
    // 50% debt at 7.5, 20% gold at 8, 30% equity at 12
    expect(h?.returnPct).toBe(9); // 8.95 shown to one decimal
    expect((h?.lowMinor ?? 0n) < (h?.midMinor ?? 0n)).toBe(true);
    expect((h?.midMinor ?? 0n) < (h?.highMinor ?? 0n)).toBe(true);
    expect(h?.afterTaxMidMinor).toBeNull();
  });
  it("shows an after-tax figure only when the person has set a tax estimate, and it is below the middle", () => {
    const p = buildPlan(held, { ...DEFAULT_ASSUMPTIONS, taxOnGrowthPct: 12.5 }, 120);
    const h = p.heldMix;
    expect(h?.afterTaxMidMinor).not.toBeNull();
    expect((h?.afterTaxMidMinor ?? 0n) < (h?.midMinor ?? 0n)).toBe(true);
  });
  it("has nothing to project when nothing is invested, and keeps the assumptions inside safe limits", () => {
    const empty = {
      ...held,
      liquidMinor: 0n,
      holdingsByClass: { cash: 0n, debt: 0n, gold: 0n, silver: 0n, equity: 0n, property: 0n },
    };
    expect(buildPlan(empty, DEFAULT_ASSUMPTIONS, 120).heldMix).toBeNull();
    const n = normaliseAssumptions({ rangePct: 99, taxOnGrowthPct: -4 });
    expect(n.rangePct).toBe(5);
    expect(n.taxOnGrowthPct).toBe(0);
  });
});

describe("life cover sizing", () => {
  const need = (o: Partial<PlanInputs>) =>
    buildPlan({ ...base, monthlyIncomeMinor: 100_000_00n, ...o }, DEFAULT_ASSUMPTIONS, 120).protection.find(
      (c) => c.id === "term",
    )?.needMinor;
  it("adds loans and takes off savings and investments already held", () => {
    // 12 x yearly income of 12,00,000 = 1,44,00,000
    expect(need({ liquidMinor: 0n, holdingsByClass: none, liabilitiesMinor: 0n })).toBe(1_440_000_000n);
    expect(need({ liquidMinor: 40_000_000n, holdingsByClass: none, liabilitiesMinor: 10_000_000n })).toBe(
      1_400_000_000n + 10_000_000n,
    );
  });
  it("is only the loans when nobody depends on the income", () => {
    expect(need({ dependants: 0, liabilitiesMinor: 5_000_000n })).toBe(5_000_000n);
  });
});
