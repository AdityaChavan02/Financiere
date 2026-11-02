/**
 * Audit of prepayment and floating-rate behaviour in amortize(). A second, minimal implementation of the stated rules
 * is used as the check; where the combination of two options is the issue, a continuity property is used instead.
 */
import { describe, expect, it } from "vitest";
import { amortize } from "./loans.js";

const roundDiv = (n: bigint, d: bigint) => (2n * n + d) / (2n * d);
function refEmi(p: bigint, bp: number, n: number): bigint {
  if (bp === 0) return roundDiv(p, BigInt(n));
  const A = 120000n + BigInt(bp);
  const B = 120000n;
  const An = A ** BigInt(n);
  return roundDiv(p * BigInt(bp) * An, B * (An - B ** BigInt(n)));
}

const base = { principalMinor: 100_000_000n, rateBp: 800, termMonths: 240, startDate: "2026-01-01" };
const paid = (s: ReturnType<typeof amortize>) => s.instalments.reduce((a, i) => a + i.principalMinor + i.prepaymentMinor, 0n);

describe("lower-payment prepayment against a reference", () => {
  it("after a lump sum with lower-payment the new payment is the level payment over the months left", () => {
    // instalments fall on the 1st; the lump sum dated 01/01/2027 is taken off after instalment 12
    const s = amortize({
      ...base,
      prepayments: [{ on: "2027-01-01", amountMinor: 20_000_000n, effect: "lower-payment" }],
    });
    const after12 = s.instalments[11];
    expect(after12?.prepaymentMinor).toBe(20_000_000n);
    const want = refEmi(after12?.balanceMinor ?? 0n, 800, 240 - 12);
    expect(s.instalments[12]?.paymentMinor).toBe(want);
    expect(s.instalments).toHaveLength(240);
    expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
    expect(paid(s)).toBe(base.principalMinor);
  });

  it("shorter-term: the payment is unchanged and the tenure matches ln-based closed form within one month", () => {
    const flat = amortize(base);
    const s = amortize({ ...base, prepayments: [{ on: "2027-01-01", amountMinor: 20_000_000n }] });
    const bal = Number(s.instalments[11]?.balanceMinor);
    const emi = Number(flat.firstPaymentMinor);
    const i = 0.08 / 12;
    const remaining = -Math.log(1 - (bal * i) / emi) / Math.log(1 + i);
    expect(Math.abs(s.instalments.length - 12 - remaining)).toBeLessThan(1);
  });
});

describe("rate change with the term kept", () => {
  it("re-levels over the months left including the instalment the new rate first applies to", () => {
    const s = amortize({ ...base, rateChanges: [{ from: "2028-01-01", rateBp: 1000 }] });
    // instalment 25 is dated 01/01/2028: balance before it is the balance after 24
    const before = s.instalments[23]?.balanceMinor ?? 0n;
    expect(s.instalments[24]?.rateBp).toBe(1000);
    expect(s.instalments[24]?.paymentMinor).toBe(refEmi(before, 1000, 240 - 24));
    expect(s.instalments).toHaveLength(240);
    expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
  });
});

describe("combining a shorter-term prepayment with a rate change", () => {
  const prepay = [{ on: "2027-01-01", amountMinor: 30_000_000n }];

  it.fails(
    "F-L2 a 1 bp rate change after a shorter-term prepayment must not move the end date by years (continuity)",
    () => {
      const without = amortize({ ...base, prepayments: prepay });
      const nudged = amortize({ ...base, prepayments: prepay, rateChanges: [{ from: "2028-01-01", rateBp: 801 }] });
      // the prepayment finishes the loan well before month 240...
      expect(without.instalments.length).toBeLessThan(200);
      // ...and 0.01% more interest from month 25 cannot honestly add more than a month or so
      expect(Math.abs(nudged.instalments.length - without.instalments.length)).toBeLessThanOrEqual(1);
    },
  );

  it("keep-payment keeps the shortened tenure under the same nudge (so the loss is specific to keep-term)", () => {
    const without = amortize({ ...base, prepayments: prepay });
    const nudged = amortize({
      ...base,
      prepayments: prepay,
      onRateChange: "keep-payment",
      rateChanges: [{ from: "2028-01-01", rateBp: 801 }],
    });
    expect(Math.abs(nudged.instalments.length - without.instalments.length)).toBeLessThanOrEqual(1);
  });
});

describe("keep-payment tenure cap", () => {
  it.fails(
    "F-L4 a schedule never ends with money still owed: it either clears to zero or says so",
    () => {
      // 8% EMI on a 30-year loan; the rate moves to 8.78% so the unchanged EMI barely covers interest (about 720+ months)
      let s: ReturnType<typeof amortize> | null = null;
      try {
        s = amortize({
          principalMinor: 100_000_000n,
          rateBp: 800,
          termMonths: 360,
          startDate: "2026-01-01",
          onRateChange: "keep-payment",
          rateChanges: [{ from: "2026-03-01", rateBp: 878 }],
        });
      } catch {
        return; // saying so is acceptable
      }
      expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
    },
  );
});

describe("prepayment options that are silently ignored", () => {
  it("lower-payment has no effect when onRateChange is keep-payment (documented by this test, S4)", () => {
    const a = amortize({
      ...base,
      onRateChange: "keep-payment",
      prepayments: [{ on: "2027-01-01", amountMinor: 20_000_000n, effect: "lower-payment" }],
    });
    const b = amortize({
      ...base,
      onRateChange: "keep-payment",
      prepayments: [{ on: "2027-01-01", amountMinor: 20_000_000n, effect: "shorter-term" }],
    });
    expect(a.instalments.length).toBe(b.instalments.length);
  });
});
