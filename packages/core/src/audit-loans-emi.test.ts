/**
 * Audit of loan maths (financial-logic-audit). The reference below is written from the textbook rule with exact
 * rational integers, not from loans.ts: instalment = P*r*(1+r)^n / ((1+r)^n - 1), r = rateBp / 120000, one
 * half-up rounding per instalment and per month of interest.
 */
import { describe, expect, it } from "vitest";
import { amortize, levelPayment } from "./loans.js";

const roundDiv = (n: bigint, d: bigint) => (2n * n + d) / (2n * d); // half up, n >= 0

/** exact EMI in minor units: P * bp * A^n / (120000 * (A^n - B^n)), A = 120000 + bp, B = 120000 */
function refEmi(p: bigint, bp: number, n: number): bigint {
  if (bp === 0) return roundDiv(p, BigInt(n));
  const A = 120000n + BigInt(bp);
  const B = 120000n;
  const An = A ** BigInt(n);
  const Bn = B ** BigInt(n);
  return roundDiv(p * BigInt(bp) * An, B * (An - Bn));
}

interface Row {
  interest: bigint;
  principal: bigint;
  payment: bigint;
  balance: bigint;
}
/** reference schedule: monthly reducing balance, last instalment clears the balance */
function refSchedule(p: bigint, bp: number, n: number): Row[] {
  const emi = refEmi(p, bp, n);
  const rows: Row[] = [];
  let bal = p;
  for (let i = 1; i <= n; i++) {
    const interest = roundDiv(bal * BigInt(bp), 120000n);
    let principal = emi - interest;
    if (i === n || principal > bal) principal = bal;
    bal -= principal;
    rows.push({ interest, principal, payment: principal + interest, balance: bal });
  }
  return rows;
}

describe("EMI against a published example and an exact reference", () => {
  it("10,00,000 at 9% for 240 months is 8,997.26 a month (standard EMI table)", () => {
    // published: Rs 8,997 (8,997.26 to the paisa); total payable 21,59,342.40 approx
    expect(levelPayment(100_000_000n, 900, 240)).toBe(899_726n);
    const s = amortize({ principalMinor: 100_000_000n, rateBp: 900, termMonths: 240, startDate: "2026-01-10" });
    expect(s.firstPaymentMinor).toBe(899_726n);
    expect(s.instalments).toHaveLength(240);
    expect(s.instalments[0]?.interestMinor).toBe(750_000n); // 10,00,000 * 0.75%
    expect(s.instalments[0]?.principalMinor).toBe(149_726n);
    expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
  });

  // F-P1: at very large principals and rates the instalment can be one paisa below the exact half-up value (see audit_reports/CALC-AUDIT-STATUS-2026-11-02.md)
  it.fails("F-P1 matches the exact reference for a grid of principals, rates and terms", () => {
    const principals = [1n, 99n, 12_345n, 5_000_000n, 100_000_000n, 7_654_321_098n, 100_000_000_000_000n];
    const rates = [0, 1, 100, 650, 825, 900, 1050, 2400, 10000];
    const terms = [1, 2, 3, 6, 12, 36, 120, 240, 360, 720];
    const bad: string[] = [];
    for (const p of principals)
      for (const bp of rates)
        for (const n of terms) {
          const got = levelPayment(p, bp, n);
          const want = refEmi(p, bp, n);
          if (got !== want) bad.push(`P=${p} bp=${bp} n=${n} got=${got} want=${want}`);
        }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it("every schedule row equals the reference row, and the invariants hold", () => {
    const cases: [bigint, number, number][] = [
      [100_000_000n, 900, 240],
      [2_500_000_000n, 850, 360],
      [10_000_000n, 1200, 36],
      [123_457n, 777, 7],
      [50_000n, 0, 12],
      [1_000n, 0, 3],
      [100_000_000_000n, 1050, 720],
      [100n, 2400, 1],
    ];
    for (const [p, bp, n] of cases) {
      const s = amortize({ principalMinor: p, rateBp: bp, termMonths: n, startDate: "2026-01-31" });
      const ref = refSchedule(p, bp, n);
      expect(s.instalments).toHaveLength(n);
      let prev = p;
      let sumPrincipal = 0n;
      let sumInterest = 0n;
      let sumPaid = 0n;
      s.instalments.forEach((r, i) => {
        const w = ref[i] as Row;
        expect(r.interestMinor, `row ${i + 1} interest P=${p} bp=${bp} n=${n}`).toBe(w.interest);
        expect(r.principalMinor, `row ${i + 1} principal`).toBe(w.principal);
        expect(r.balanceMinor).toBe(w.balance);
        expect(r.balanceMinor).toBeGreaterThanOrEqual(0n);
        expect(r.balanceMinor).toBeLessThanOrEqual(prev);
        expect(r.paymentMinor).toBe(r.interestMinor + r.principalMinor);
        prev = r.balanceMinor;
        sumPrincipal += r.principalMinor;
        sumInterest += r.interestMinor;
        sumPaid += r.paymentMinor;
      });
      expect(sumPrincipal).toBe(p); // principal parts add up to the principal
      expect(sumPaid - sumInterest).toBe(p); // interest total = instalments - principal
      expect(s.totalInterestMinor).toBe(sumInterest);
      expect(s.totalPaidMinor).toBe(sumPaid);
      expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
    }
  });

  it("0% interest, 1-month term, huge amounts", () => {
    const z = amortize({ principalMinor: 1_000_001n, rateBp: 0, termMonths: 3, startDate: "2026-01-01" });
    expect(z.totalInterestMinor).toBe(0n);
    expect(z.instalments.reduce((s, i) => s + i.principalMinor, 0n)).toBe(1_000_001n);
    const one = amortize({ principalMinor: 10_000_000n, rateBp: 1200, termMonths: 1, startDate: "2026-01-01" });
    expect(one.instalments).toHaveLength(1);
    expect(one.instalments[0]?.interestMinor).toBe(100_000n); // 1% for the month
    expect(one.instalments[0]?.paymentMinor).toBe(10_100_000n);
    const big = amortize({ principalMinor: 10n ** 15n, rateBp: 900, termMonths: 360, startDate: "2026-01-01" });
    expect(big.instalments.at(-1)?.balanceMinor).toBe(0n);
  });

  it("instalment dates keep the start day and clamp to month end without drifting (31st, leap day)", () => {
    const s = amortize({ principalMinor: 10_000_000n, rateBp: 900, termMonths: 14, startDate: "2027-12-31" });
    const dates = s.instalments.map((i) => i.date);
    expect(dates.slice(0, 4)).toEqual(["2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]);
    const leap = amortize({ principalMinor: 10_000_000n, rateBp: 900, termMonths: 25, startDate: "2028-02-29" });
    const ld = leap.instalments.map((i) => i.date);
    expect(ld[11]).toBe("2029-02-28");
    expect(ld[12]).toBe("2029-03-29");
    expect(ld[24]).toBe("2030-03-29");
  });
});
