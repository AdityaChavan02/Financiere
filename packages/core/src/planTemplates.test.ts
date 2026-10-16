import { describe, expect, it } from "vitest";
import { ASSET_CLASSES, buildPlan, DEFAULT_ASSUMPTIONS, type PlanInputs } from "./plan.js";
import {
  applyTemplateAssumptions,
  BUILT_IN_TEMPLATES,
  builtInTemplate,
  designAllocation,
  designTemplate,
  evaluateGuardrails,
  StoredTemplateSchema,
  type TemplateAnswers,
  TemplateAnswersSchema,
  templateBlendedReturn,
} from "./planTemplates.js";

const sum = (m: Record<string, number>) => Object.values(m).reduce((s, n) => s + n, 0);

const inputs: PlanInputs = {
  monthlyIncomeMinor: 10_000_000n,
  monthlyExpenseMinor: 6_000_000n,
  liquidMinor: 36_000_000n, // six months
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
  activePolicies: 0,
  policiesWithoutNominee: 0,
  dependants: 2,
  hasWill: false,
  goalsExtraPerMonthMinor: 0n,
  goalsDueInHorizonMinor: 0n,
};

describe("built-in templates", () => {
  it("there are at least five, each with its mind-set, asks, who it suits and a source or origin", () => {
    expect(BUILT_IN_TEMPLATES.length).toBeGreaterThanOrEqual(5);
    for (const t of BUILT_IN_TEMPLATES) {
      expect(t.psychology.length, t.id).toBeGreaterThan(40);
      expect(t.asks.length, t.id).toBeGreaterThan(1);
      expect(t.suits.length, t.id).toBeGreaterThan(0);
      expect(t.notFor.length, t.id).toBeGreaterThan(0);
      expect(t.guardrails.length, t.id).toBeGreaterThan(0);
      expect(t.origin.length, t.id).toBeGreaterThan(30);
    }
  });

  it("every fixed mix adds up to exactly 100 and never goes negative", () => {
    for (const t of BUILT_IN_TEMPLATES) {
      if (!t.allocation) continue;
      expect(sum(t.allocation), t.id).toBe(100);
      for (const c of ASSET_CLASSES) expect(t.allocation[c], `${t.id} ${c}`).toBeGreaterThanOrEqual(0);
    }
  });

  it("ids are unique and any figures quoted are a sensible range", () => {
    expect(new Set(BUILT_IN_TEMPLATES.map((t) => t.id)).size).toBe(BUILT_IN_TEMPLATES.length);
    for (const t of BUILT_IN_TEMPLATES) {
      const r = t.history.approxReturnPct;
      if (r) {
        expect(r[0], t.id).toBeLessThanOrEqual(r[1]);
        expect(r[0]).toBeGreaterThan(0);
        expect(r[1]).toBeLessThan(25);
      }
      expect(t.history.caveat).toMatch(/not a forecast/i);
    }
  });

  it("the publicly documented mixes are what the sources say", () => {
    // Buffett: 90% index fund, 10% short-term government bonds
    expect(builtInTemplate("patient-compounder")?.allocation).toMatchObject({ equity: 90, debt: 10 });
    // Browne: a quarter each in shares, bonds, gold and cash
    expect(builtInTemplate("four-quarters")?.allocation).toMatchObject({
      equity: 25,
      debt: 25,
      gold: 25,
      cash: 25,
    });
    // Bogle: the classic 60/40
    expect(builtInTemplate("index-and-forget")?.allocation).toMatchObject({ equity: 60, debt: 40 });
    // Dalio replica: about 30% shares, 55% bonds, 15% gold and commodities
    const aw = builtInTemplate("all-seasons")?.allocation;
    expect(aw).toMatchObject({ equity: 30, debt: 55 });
    expect((aw?.gold ?? 0) + (aw?.silver ?? 0)).toBe(15);
  });

  it("a chosen template changes the plan's target mix, and the life-stage default leaves it alone", () => {
    const t = builtInTemplate("patient-compounder");
    if (!t) throw new Error("missing");
    const a = applyTemplateAssumptions(DEFAULT_ASSUMPTIONS, t);
    expect(a.returns.equity).toBe(11);
    expect(a.returns.debt).toBe(DEFAULT_ASSUMPTIONS.returns.debt);
    const withT = buildPlan(inputs, a, 240, undefined, { target: t.allocation });
    expect(withT.allocation.target.equity).toBe(90);
    const plain = buildPlan(inputs, DEFAULT_ASSUMPTIONS, 240);
    expect(plain.allocation.target.equity).not.toBe(90);
    expect(templateBlendedReturn(t, a)).toBeCloseTo(0.9 * 11 + 0.1 * DEFAULT_ASSUMPTIONS.returns.debt, 1);
    expect(templateBlendedReturn(builtInTemplate("life-stage") as never, a)).toBeNull();
  });
});

describe("guardrails", () => {
  it("meets, misses and cannot-measure are told apart, in encouraging and cautious words", () => {
    const fortress = builtInTemplate("fortress");
    if (!fortress) throw new Error("missing");
    const plan = buildPlan(inputs, applyTemplateAssumptions(DEFAULT_ASSUMPTIONS, fortress), 120, undefined, {
      target: fortress.allocation,
    });
    const r = Object.fromEntries(evaluateGuardrails(plan, fortress).map((g) => [g.id, g]));
    // six months of cover against a twelve-month rule
    expect(r.emergency?.status).toBe("gap");
    expect(r.emergency?.message).toMatch(/asks for at least 12/);
    // 40% saved, 10% of income on loans
    expect(r.saving?.status).toBe("ok");
    expect(r.saving?.message).toMatch(/You meet this/);
    expect(r.debt?.status).toBe("ok");

    const empty = buildPlan(
      {
        ...inputs,
        holdingsByClass: { cash: 0n, debt: 0n, gold: 0n, silver: 0n, equity: 0n, property: 0n },
        liquidMinor: 0n,
      },
      DEFAULT_ASSUMPTIONS,
      120,
    );
    const e = evaluateGuardrails(empty, builtInTemplate("patient-compounder") as never);
    expect(e.find((g) => g.id === "equity")?.status).toBe("info");
  });
});

const answers: TemplateAnswers = {
  name: "Mine",
  onCrash: "wait",
  tolerableFallPct: 20,
  priority: "steady",
  yearsAhead: 15,
  income: "steady",
  emergencyMonths: 6,
  savingsRatePct: 20,
  avoid: [],
};

describe("making your own template", () => {
  it("is deterministic and always a whole 100", () => {
    for (const fall of [5, 10, 20, 30, 40, 60])
      for (const onCrash of ["sell", "wait", "buy"] as const)
        for (const priority of ["safety", "steady", "growth", "surprises"] as const)
          for (const yearsAhead of [1, 4, 8, 20])
            for (const avoid of [
              [],
              ["equity"],
              ["gold"],
              ["equity", "gold"],
            ] as TemplateAnswers["avoid"][]) {
              const a = { ...answers, tolerableFallPct: fall, onCrash, priority, yearsAhead, avoid };
              const m = designAllocation(a);
              expect(sum(m)).toBe(100);
              for (const c of ASSET_CLASSES) expect(m[c]).toBeGreaterThanOrEqual(0);
              expect(designAllocation(a)).toEqual(m);
              if (avoid.includes("equity")) expect(m.equity).toBe(0);
              if (avoid.includes("gold")) expect(m.gold).toBe(0);
            }
  });

  it("a nervous person with a short horizon gets less in shares than a calm person with a long one", () => {
    const nervous = designAllocation({
      ...answers,
      onCrash: "sell",
      tolerableFallPct: 10,
      yearsAhead: 2,
      priority: "safety",
    });
    const bold = designAllocation({
      ...answers,
      onCrash: "buy",
      tolerableFallPct: 40,
      yearsAhead: 25,
      priority: "growth",
    });
    expect(nervous.equity).toBeLessThan(bold.equity);
    expect(nervous.equity).toBeLessThanOrEqual(15);
    expect(bold.equity).toBeGreaterThanOrEqual(65);
  });

  it("short money never goes into shares, whatever the nerve", () => {
    expect(
      designAllocation({
        ...answers,
        onCrash: "buy",
        tolerableFallPct: 60,
        yearsAhead: 1,
        priority: "growth",
      }).equity,
    ).toBeLessThanOrEqual(15);
  });

  it("uneven income lifts the emergency fund and tightens the loan rule", () => {
    const t = designTemplate({ ...answers, income: "uneven", emergencyMonths: 6 }, "x");
    expect(t.assumptions.emergencyMonths).toBe(9);
    expect(t.guardrails.find((g) => g.id === "debt")?.value).toBe(25);
  });

  it("the template carries the person's own words and passes its own storage check", () => {
    const t = designTemplate({ ...answers, note: "Slow and steady" }, "abc");
    expect(t.psychology).toContain("Slow and steady");
    expect(t.psychology).toContain("20%");
    expect(StoredTemplateSchema.safeParse(JSON.parse(JSON.stringify(t))).success).toBe(true);
  });

  it("refuses nonsense answers", () => {
    expect(TemplateAnswersSchema.safeParse({ ...answers, tolerableFallPct: 200 }).success).toBe(false);
    expect(TemplateAnswersSchema.safeParse({ ...answers, name: "  " }).success).toBe(false);
  });
});
