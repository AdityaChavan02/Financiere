/**
 * Audit of loan interest rounding. loans.ts promises "each month's interest is rounded half-up to the minor unit exactly
 * once". The exact value of balance * rateBp / 120000 is compared with what the schedule charges.
 */
import { describe, expect, it } from "vitest";
import { amortize } from "./loans.js";

const roundDiv = (n: bigint, d: bigint) => (2n * n + d) / (2n * d);

describe("interest rounding rule", () => {
  // 1,00,00,020 paise at 10% a year: interest is exactly 833,333.5 paise, so half-up is 833,334
  it.fails("F-L3 an exact half-paisa of interest rounds up (monthlyRate is truncated at 1e-18 so it rounds down)", () => {
    const s = amortize({ principalMinor: 100_000_020n, rateBp: 1000, termMonths: 12, startDate: "2026-01-01" });
    expect(s.instalments[0]?.interestMinor).toBe(roundDiv(100_000_020n * 1000n, 120000n));
  });

  it.fails("F-L3 over random realistic 20-year loans, every month's interest is the exact half-up value", () => {
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const rates = [750, 800, 825, 850, 875, 900, 950, 1000, 1050, 1100, 1200, 1250];
    let badRows = 0;
    for (let t = 0; t < 400; t++) {
      const bp = rates[Math.floor(rnd() * rates.length)] as number;
      const p = BigInt(Math.floor(50_000_000 + rnd() * 50_000_000_000));
      const s = amortize({ principalMinor: p, rateBp: bp, termMonths: 240, startDate: "2026-01-01" });
      let bal = p;
      for (const r of s.instalments) {
        if (roundDiv(bal * BigInt(bp), 120000n) !== r.interestMinor) badRows++;
        bal = r.balanceMinor;
      }
    }
    expect(badRows).toBe(0);
  });

  it("the cumulative error stays within a couple of paise per loan (so it is S4, not wrong money)", () => {
    const p = 5_000_000_000n;
    const s = amortize({ principalMinor: p, rateBp: 1000, termMonths: 240, startDate: "2026-01-01" });
    let bal = p;
    let exact = 0n;
    for (const r of s.instalments) {
      exact += roundDiv(bal * 1000n, 120000n);
      bal = r.balanceMinor;
    }
    const diff = exact - s.totalInterestMinor;
    expect(diff >= 0n && diff <= 5n).toBe(true);
  });
});
