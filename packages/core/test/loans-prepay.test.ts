import { describe, expect, it } from "vitest";
import { amortize } from "../src/loans.js";

const base = { principalMinor: 100_000_000n, rateBp: 800, termMonths: 240, startDate: "2026-01-01" };
const principalPaid = (s: ReturnType<typeof amortize>) => s.instalments.reduce((a, i) => a + i.principalMinor + i.prepaymentMinor, 0n);

describe("a rate change that keeps the payment (G-P4)", () => {
  it("a rise stretches the tenure, a fall shortens it, and both end at exactly zero", () => {
    const flat = amortize(base);
    const up = amortize({ ...base, onRateChange: "keep-payment", rateChanges: [{ from: "2028-01-01", rateBp: 1000 }] });
    const down = amortize({ ...base, onRateChange: "keep-payment", rateChanges: [{ from: "2028-01-01", rateBp: 600 }] });
    expect(up.instalments.length).toBeGreaterThan(240);
    expect(down.instalments.length).toBeLessThan(240);
    for (const s of [up, down]) {
      expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
      expect(principalPaid(s)).toBe(base.principalMinor);
    }
    // the EMI is the one on the sanction letter until the last, smaller, instalment
    expect(up.instalments[5]?.paymentMinor).toBe(flat.firstPaymentMinor);
    expect(up.instalments.at(-2)?.paymentMinor).toBe(flat.firstPaymentMinor);
    expect(up.totalInterestMinor).toBeGreaterThan(flat.totalInterestMinor);
  });

  it("says so when the payment no longer covers the interest, instead of looping", () => {
    expect(() =>
      amortize({ principalMinor: 100_000_000n, rateBp: 100, termMonths: 240, startDate: "2026-01-01", onRateChange: "keep-payment", rateChanges: [{ from: "2026-06-01", rateBp: 10000 }] }),
    ).toThrow(/never end/);
  });

  it("the default is unchanged: the payment is re-levelled and the end date stays", () => {
    const s = amortize({ ...base, rateChanges: [{ from: "2028-01-01", rateBp: 1000 }] });
    expect(s.instalments).toHaveLength(240);
  });
});

describe("a lump-sum prepayment (G-P4)", () => {
  it("shorter-term keeps the payment, finishes sooner and pays less interest", () => {
    const flat = amortize(base);
    const s = amortize({ ...base, prepayments: [{ on: "2027-01-01", amountMinor: 20_000_000n }] });
    expect(s.instalments.length).toBeLessThan(240);
    expect(s.totalInterestMinor).toBeLessThan(flat.totalInterestMinor);
    expect(s.instalments[3]?.paymentMinor).toBe(flat.firstPaymentMinor);
    expect(s.instalments.find((i) => i.prepaymentMinor > 0n)?.date).toBe("2027-01-01");
    expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
    expect(principalPaid(s)).toBe(base.principalMinor);
  });

  it("lower-payment keeps the end date and the payment falls", () => {
    const flat = amortize(base);
    const s = amortize({ ...base, prepayments: [{ on: "2027-01-01", amountMinor: 20_000_000n, effect: "lower-payment" }] });
    expect(s.instalments).toHaveLength(240);
    expect(s.instalments.at(-2)?.paymentMinor).toBeLessThan(flat.firstPaymentMinor);
    expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
    expect(principalPaid(s)).toBe(base.principalMinor);
  });

  it("a prepayment larger than the balance clears the loan and no more is taken", () => {
    const s = amortize({ ...base, prepayments: [{ on: "2026-06-01", amountMinor: 999_999_999_999n }] });
    expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
    expect(principalPaid(s)).toBe(base.principalMinor);
    expect(s.instalments.length).toBeLessThan(10);
  });

  it("refuses a prepayment of nothing", () => {
    expect(() => amortize({ ...base, prepayments: [{ on: "2027-01-01", amountMinor: 0n }] })).toThrow(/positive/);
  });
});
