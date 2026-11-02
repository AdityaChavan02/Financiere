/**
 * Audit (budgets: pure maths in packages/core). Seeded random inputs, each checked against a closed form or a
 * second reading of the rule written here. No database.
 */
import { describe, expect, it } from "vitest";
import {
  attributeSpend,
  budgetLine,
  carryForward,
  keptMinor,
  medianMinor,
  monthsBetween,
  savingRatePct,
  suggestedDailyMinor,
} from "@financer/core";

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

describe("carry-forward of unused money", () => {
  it("hand-worked: 600 carried, +1000 budget, -1500 spent = 100 carried; a month over by 500 carries 0", () => {
    expect(
      carryForward([
        { budgetMinor: 100000n, spentMinor: 40000n },
        { budgetMinor: 100000n, spentMinor: 150000n },
      ]),
    ).toBe(10000n);
    expect(carryForward([{ budgetMinor: 100000n, spentMinor: 150000n }])).toBe(0n);
    expect(carryForward([])).toBe(0n);
    expect(carryForward([], 500n)).toBe(500n);
    expect(carryForward([], -500n)).toBe(0n);
  });

  it("matches the closed form for 2000 seeded random histories (Lindley recursion, carry never below zero)", () => {
    const r = rng(20261102);
    for (let k = 0; k < 2000; k++) {
      const n = int(r, 0, 12);
      const ys: bigint[] = [];
      const months = [];
      for (let i = 0; i < n; i++) {
        const b = BigInt(int(r, 0, 200000));
        const s = BigInt(int(r, 0, 300000));
        months.push({ budgetMinor: b, spentMinor: s });
        ys.push(b - s);
      }
      const c0 = BigInt(int(r, 0, 5000));
      // closed form: the largest of 0, the starting carry plus everything, and every run of months ending now
      let best = 0n;
      const total = ys.reduce((t, y) => t + y, c0);
      if (total > best) best = total;
      for (let from = 0; from < n; from++) {
        let run = 0n;
        for (let i = from; i < n; i++) run += ys[i] as bigint;
        if (run > best) best = run;
      }
      expect(carryForward(months, c0)).toBe(best);
    }
  });
});

describe("attributing spending to the nearest budgeted category", () => {
  it("every paisa of spending lands in exactly one place, under its nearest budgeted ancestor", () => {
    const r = rng(7);
    for (let k = 0; k < 500; k++) {
      const n = int(r, 1, 14);
      const parentOf = new Map<string, string | null>();
      const cats = Array.from({ length: n }, (_, i) => `c${i}`);
      cats.forEach((id, i) => parentOf.set(id, i === 0 || r() < 0.3 ? null : (cats[int(r, 0, i - 1)] as string)));
      const budgeted = new Set(cats.filter(() => r() < 0.4));
      const spent = new Map<string | null, bigint>();
      let total = 0n;
      for (const id of [...cats, null]) {
        if (r() < 0.6) {
          const v = BigInt(int(r, 1, 100000));
          spent.set(id, v);
          total += v;
        }
      }
      const got = attributeSpend(spent, parentOf, budgeted);
      const sumGot =
        [...got.byBudgetedCategory.values()].reduce((t, v) => t + v, 0n) +
        [...got.unbudgeted.values()].reduce((t, v) => t + v, 0n);
      expect(sumGot).toBe(total);
      // the second reading: walk up from each category until a budgeted one is found, and add it there
      const wantByOwner = new Map<string, bigint>();
      const wantUnbudgeted = new Map<string | null, bigint>();
      for (const [id, v] of spent) {
        let owner: string | null = null;
        let cur: string | null | undefined = id;
        while (cur) {
          if (budgeted.has(cur)) {
            owner = cur;
            break;
          }
          cur = parentOf.get(cur);
        }
        if (owner) wantByOwner.set(owner, (wantByOwner.get(owner) ?? 0n) + v);
        else wantUnbudgeted.set(id, v);
      }
      for (const id of budgeted) expect(got.byBudgetedCategory.get(id) ?? 0n).toBe(wantByOwner.get(id) ?? 0n);
      expect(new Map([...got.unbudgeted].filter(([, v]) => v > 0n))).toEqual(wantUnbudgeted);
    }
  });
});

describe("the figures on a budget line", () => {
  it("hand-worked: budget 1000.00 + carried 100.00 = 1100.00; spent 1500.00 is over, and bills to pay come off what is free", () => {
    const over = budgetLine({
      budgetMinor: 100000n,
      rolledInMinor: 10000n,
      spentMinor: 150000n,
      billsReservedMinor: 0n,
    });
    expect(over.availableMinor).toBe(110000n);
    expect(over.remainingMinor).toBe(-40000n);
    expect(over.status).toBe("over");
    const ok = budgetLine({
      budgetMinor: 50000n,
      rolledInMinor: 0n,
      spentMinor: 12345n,
      billsReservedMinor: 4000n,
    });
    expect(ok.remainingMinor).toBe(37655n);
    expect(ok.freeMinor).toBe(33655n);
    expect(ok.status).toBe("ok");
    expect(ok.ratio).toBe(0.2469);
  });
});

describe("what can be spent per day", () => {
  it("hand-worked, leap year: on 28 February 2028 two days are left (28th and 29th)", () => {
    expect(suggestedDailyMinor(100000n, "2028-02-28", "2028-02")).toBe(50000n);
  });
  it("hand-worked: 28 November with 90.00 free and 3 days left (28th, 29th, 30th) is 30.00 a day", () => {
    expect(suggestedDailyMinor(9000n, "2026-11-28", "2026-11")).toBe(3000n);
  });
  it("nothing is suggested when nothing is free, and for a month that is not the one in progress", () => {
    expect(suggestedDailyMinor(-1n, "2026-11-28", "2026-11")).toBe(0n);
    expect(suggestedDailyMinor(9000n, "2026-11-28", "2026-10")).toBeNull();
  });
});

describe("months and medians", () => {
  it("counts months across a year end, and across a leap February", () => {
    expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(monthsBetween("2028-02", "2028-04")).toEqual(["2028-02", "2028-03"]);
    expect(monthsBetween("2026-05", "2026-05")).toEqual([]);
  });
  it("the median of six months counts the months with nothing spent (0,0,0,0,5000,5000 is 0), which is the rule the typical figure states", () => {
    expect(medianMinor([0n, 0n, 0n, 0n, 5000n, 5000n])).toBe(0n);
    expect(medianMinor([5000n, 5000n])).toBe(5000n);
  });
});

describe("kept and the saving rate", () => {
  it("hand-worked: income 1000.00, spent 800.00 of which 100.00 went into investments, so 300.00 is kept (30%)", () => {
    const f = { incomeMinor: 100000n, spentMinor: 80000n, investedMinor: 10000n };
    expect(keptMinor(f)).toBe(30000n);
    expect(savingRatePct(f)).toBe(30);
  });
  it("the saving rate is rounded toward zero to a whole percent (5999 of 30000 paise is 19%, not 20%)", () => {
    expect(savingRatePct({ incomeMinor: 30000n, spentMinor: 24001n, investedMinor: 0n })).toBe(19);
  });
});
