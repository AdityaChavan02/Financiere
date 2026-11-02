/**
 * Audit of the plan engine (class C, projections). The checks use a second, independent float simulation written from
 * the stated rules (monthly compounding at (1+r)^(1/12)-1, saving stepped up every 12 months, inflation as a power) and
 * properties that must hold whatever the inputs.
 */
import { describe, expect, it } from "vitest";
import {
  ASSET_CLASSES,
  blendedReturn,
  buildPlan,
  DEFAULT_ASSUMPTIONS,
  HORIZONS,
  type PlanInputs,
  targetAllocation,
} from "./plan.js";

const none = { cash: 0n, debt: 0n, gold: 0n, silver: 0n, equity: 0n, property: 0n };
const inputs: PlanInputs = {
  monthlyIncomeMinor: 10_000_000n, // 1,00,000
  monthlyExpenseMinor: 6_000_000n, // 60,000
  liquidMinor: 40_000_000n,
  holdingsByClass: { ...none, debt: 20_000_000n, equity: 30_000_000n, gold: 5_000_000n },
  liabilitiesMinor: 0n,
  monthlyDebtServiceMinor: 1_500_000n,
  termCoverMinor: 0n,
  healthCoverMinor: 0n,
  activePolicies: 0,
  policiesWithoutNominee: 0,
  dependants: 2,
  hasWill: false,
  goalsExtraPerMonthMinor: 0n,
  goalsDueInHorizonMinor: 0n,
};
const a = DEFAULT_ASSUMPTIONS;

/** independent future value: start grows monthly, saving added at month end, stepped up at months 13, 25, ... */
function fv(start: number, saving: number, months: number, retPct: number, stepPct: number): number {
  const r = (1 + retPct / 100) ** (1 / 12) - 1;
  let v = start;
  let s = saving;
  for (let m = 1; m <= months; m++) {
    if (m > 1 && (m - 1) % 12 === 0) s *= 1 + stepPct / 100;
    v = v * (1 + r) + s;
  }
  return v;
}

describe("target allocation", () => {
  it("adds to exactly 100 and never goes negative for every span and risk profile", () => {
    for (const h of HORIZONS)
      for (const p of ["conservative", "balanced", "growth"] as const) {
        const t = targetAllocation(h.months, p);
        const sum = ASSET_CLASSES.reduce((s, c) => s + t[c], 0);
        expect(sum, `${h.id} ${p}`).toBe(100);
        for (const c of ASSET_CLASSES) expect(t[c]).toBeGreaterThanOrEqual(0);
      }
  });
});

describe("projection and independence number", () => {
  const plan = buildPlan(inputs, a, 120);
  const blended = blendedReturn(plan.allocation.target, a.returns);
  const pool = 40_000_000 - 6_000_000 * 6 + 20_000_000 + 30_000_000 + 5_000_000; // liquid above 6 months + holdings

  it("the amount invested today is the holdings plus the cash above the emergency fund", () => {
    expect(Number(plan.allocation.investedMinor)).toBe(pool);
  });

  it("nominal value at the horizon equals an independent simulation", () => {
    const want = fv(pool, 4_000_000, 120, blended, a.incomeGrowthPct);
    expect(Math.abs(Number(plan.atHorizon.nominalMinor) - want)).toBeLessThan(want * 1e-9 + 2);
    const real = want / (1 + a.inflationPct / 100) ** 10;
    expect(Math.abs(Number(plan.atHorizon.realMinor) - real)).toBeLessThan(real * 1e-9 + 2);
  });

  it("contributed equals the stepped-up savings, growth is value less start less contributions", () => {
    let c = 0;
    let s = 4_000_000;
    for (let m = 1; m <= 120; m++) {
      if (m > 1 && (m - 1) % 12 === 0) s *= 1.07;
      c += s;
    }
    expect(Math.abs(Number(plan.atHorizon.contributedMinor) - c)).toBeLessThan(2);
    expect(
      Math.abs(
        Number(plan.atHorizon.growthMinor) - (Number(plan.atHorizon.nominalMinor) - pool - Number(plan.atHorizon.contributedMinor)),
      ),
    ).toBeLessThan(3);
  });

  it("the independence number is 12 x monthly spending, inflated, divided by the withdrawal rate", () => {
    const today = (6_000_000 * 12) / 0.035;
    expect(Math.abs(Number(plan.independence.numberTodayMinor) - today)).toBeLessThan(2);
    const atH = today * 1.06 ** 10;
    expect(Math.abs(Number(plan.independence.numberAtHorizonMinor) - atH)).toBeLessThan(atH * 1e-12 + 2);
  });

  it("saving the amount it asks for lands exactly on the independence number at the horizon", () => {
    const needed = plan.independence.monthlyNeededMinor;
    const again = buildPlan({ ...inputs, monthlyIncomeMinor: inputs.monthlyExpenseMinor + needed }, a, 120);
    const gap = Number(again.atHorizon.nominalMinor) - Number(plan.independence.numberAtHorizonMinor);
    // needed is rounded to a paisa and compounded: the pot can differ by a few hundred paise, not more
    expect(Math.abs(gap)).toBeLessThan(2_000);
  });

  it("years at the current pace agrees with an independent search", () => {
    const years = plan.independence.yearsAtCurrentPace;
    let found: number | null = null;
    for (let m = 1; m <= 900 && found === null; m++) {
      const v = fv(pool, 4_000_000, m, blended, a.incomeGrowthPct);
      if (v >= ((6_000_000 * 12) / 0.035) * (1 + a.inflationPct / 100) ** (m / 12)) found = m;
    }
    expect(years).toBe(found === null ? null : Math.round((found / 12) * 10) / 10);
  });

  it("allocation moves net to zero (what is added somewhere is taken from elsewhere, within a paisa a class)", () => {
    const net = ASSET_CLASSES.reduce((s, c) => s + plan.allocation.deltaMinor[c], 0n);
    expect(Number(net < 0n ? -net : net)).toBeLessThanOrEqual(ASSET_CLASSES.length);
  });

  it("a horizon of 1 month works and the last projection point is the horizon value", () => {
    const p = buildPlan(inputs, a, 1);
    expect(p.projection.at(-1)?.month).toBe(1);
    expect(p.projection.at(-1)?.nominalMinor).toBe(p.atHorizon.nominalMinor);
    const big = buildPlan(inputs, a, 900);
    expect(big.projection.at(-1)?.month).toBe(900);
    expect(big.projection.at(-1)?.nominalMinor).toBe(big.atHorizon.nominalMinor);
  });
});

describe("protection checks", () => {
  it("emergency fund need is months x spending and the gap is what cash lacks", () => {
    const p = buildPlan({ ...inputs, liquidMinor: 10_000_000n }, a, 60);
    expect(p.today.emergencyTargetMinor).toBe(36_000_000n);
    expect(p.today.emergencyGapMinor).toBe(26_000_000n);
  });

  it("life cover need is a multiple of yearly income less financial assets, plus loans, and zero with nobody depending", () => {
    // 12 x 12,00,000 = 1,44,00,000 ; assets 4,00,000 + 55,00,000 ... (cash 40,00,000 + 55,00,000 invested)
    const p = buildPlan({ ...inputs, liabilitiesMinor: 2_000_000n }, a, 60);
    const need = 12n * 12n * 10_000_000n - (40_000_000n + 55_000_000n) + 2_000_000n;
    expect(p.protection.find((c) => c.id === "term")?.needMinor).toBe(need);
    const solo = buildPlan({ ...inputs, dependants: 0, liabilitiesMinor: 2_000_000n }, a, 60);
    expect(solo.protection.find((c) => c.id === "term")?.needMinor).toBe(2_000_000n);
  });

  it("loan payments against income is the percentage of income, and the 40% line is inclusive", () => {
    const p = buildPlan({ ...inputs, monthlyDebtServiceMinor: 4_000_000n }, a, 60);
    expect(p.today.debtServiceRatioPct).toBe(40);
    expect(p.protection.find((c) => c.id === "debt")?.status).toBe("ok");
    const q = buildPlan({ ...inputs, monthlyDebtServiceMinor: 4_100_000n }, a, 60);
    expect(q.protection.find((c) => c.id === "debt")?.status).toBe("gap");
  });
});
