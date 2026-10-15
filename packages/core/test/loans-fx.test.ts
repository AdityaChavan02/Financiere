import { describe, expect, it } from "vitest";
import {
  amortize,
  convertMinor,
  formatRate,
  invertRate,
  levelPayment,
  parseAccountDetails,
  parseRate,
  pickRate,
} from "../src/index.js";

describe("loan maths", () => {
  it("matches the standard EMI for 10 lakh at 8% over 20 years", () => {
    // well-known figure: Rs 8,364.40 per month
    const emi = levelPayment(100_000_000n, 800, 240);
    expect(emi).toBe(836_440n);
  });

  it("clears to exactly zero and totals reconcile", () => {
    const s = amortize({
      principalMinor: 100_000_000n,
      rateBp: 800,
      termMonths: 240,
      startDate: "2026-01-31",
    });
    expect(s.instalments).toHaveLength(240);
    expect(s.instalments.at(-1)?.balanceMinor).toBe(0n);
    const principal = s.instalments.reduce((a, i) => a + i.principalMinor, 0n);
    expect(principal).toBe(100_000_000n);
    expect(s.totalPaidMinor).toBe(100_000_000n + s.totalInterestMinor);
    // month-end start dates stay valid: 31 Jan -> 28 Feb
    expect(s.instalments[0]?.date).toBe("2026-02-28");
    expect(s.instalments[1]?.date).toBe("2026-03-31");
  });

  it("handles a zero-rate loan as equal parts", () => {
    const s = amortize({ principalMinor: 120_000n, rateBp: 0, termMonths: 12, startDate: "2026-01-01" });
    expect(s.firstPaymentMinor).toBe(10_000n);
    expect(s.totalInterestMinor).toBe(0n);
  });

  it("re-levels the payment when the rate changes, and still ends at zero", () => {
    const fixed = amortize({
      principalMinor: 50_000_000n,
      rateBp: 800,
      termMonths: 120,
      startDate: "2026-01-01",
    });
    const variable = amortize({
      principalMinor: 50_000_000n,
      rateBp: 800,
      termMonths: 120,
      startDate: "2026-01-01",
      rateChanges: [{ from: "2028-01-01", rateBp: 1000 }],
    });
    expect(variable.instalments.at(-1)?.balanceMinor).toBe(0n);
    expect(variable.totalInterestMinor).toBeGreaterThan(fixed.totalInterestMinor);
    expect(variable.instalments.find((i) => i.date >= "2028-02-01")?.rateBp).toBe(1000);
  });

  it("refuses nonsense terms", () => {
    expect(() =>
      amortize({ principalMinor: 0n, rateBp: 800, termMonths: 12, startDate: "2026-01-01" }),
    ).toThrow();
    expect(() =>
      amortize({ principalMinor: 1n, rateBp: 800, termMonths: 0, startDate: "2026-01-01" }),
    ).toThrow();
    expect(() =>
      amortize({ principalMinor: 1n, rateBp: 20000, termMonths: 12, startDate: "2026-01-01" }),
    ).toThrow();
  });
});

describe("exchange rates", () => {
  it("parses and prints decimal rates exactly", () => {
    expect(parseRate("83.254")).toBe(832_540_000_000n);
    expect(formatRate(832_540_000_000n)).toBe("83.254");
    expect(parseRate("0")).toBeNull();
    expect(parseRate("-1")).toBeNull();
    expect(parseRate("1e5")).toBeNull();
    expect(parseRate("1.12345678901")).toBeNull();
  });

  it("converts between currencies with different minor-unit sizes", () => {
    // 100.00 USD at 83.25 INR = 8325.00 INR
    expect(convertMinor(10_000n, "USD", "INR", parseRate("83.25") as bigint)).toBe(832_500n);
    // 1000 JPY (0 digits) at 0.55 INR = 550.00 INR
    expect(convertMinor(1_000n, "JPY", "INR", parseRate("0.55") as bigint)).toBe(55_000n);
    // 1.000 KWD (3 digits) at 270 INR = 270.00 INR
    expect(convertMinor(1_000n, "KWD", "INR", parseRate("270") as bigint)).toBe(27_000n);
    // negative amounts round away from zero symmetrically
    expect(convertMinor(-1n, "USD", "INR", parseRate("0.5") as bigint)).toBe(-1n);
    expect(convertMinor(1n, "USD", "INR", parseRate("0.5") as bigint)).toBe(1n);
    expect(convertMinor(500n, "INR", "INR", parseRate("5") as bigint)).toBe(500n);
  });

  it("inverts a rate", () => {
    const inv = invertRate(parseRate("80") as bigint);
    expect(formatRate(inv)).toBe("0.0125");
  });

  it("picks the exact day, else the latest earlier day within the window, else nothing", () => {
    const rows = [
      { from: "USD", to: "INR", date: "2026-05-01", rate: parseRate("83") as bigint },
      { from: "USD", to: "INR", date: "2026-05-04", rate: parseRate("84") as bigint },
      { from: "INR", to: "EUR", date: "2026-05-05", rate: parseRate("0.011") as bigint },
    ];
    expect(pickRate(rows, "USD", "INR", "2026-05-04")?.rate).toBe(parseRate("84"));
    expect(pickRate(rows, "USD", "INR", "2026-05-06")?.date).toBe("2026-05-04"); // weekend gap
    expect(pickRate(rows, "USD", "INR", "2026-04-30")).toBeNull(); // nothing earlier
    expect(pickRate(rows, "USD", "INR", "2026-06-30")).toBeNull(); // too stale: never guess
    // only the opposite pair is known: it is inverted
    const inv = pickRate(rows, "EUR", "INR", "2026-05-05");
    expect(inv?.inverted).toBe(true);
    expect(Number(formatRate(inv?.rate as bigint))).toBeGreaterThan(90);
    expect(pickRate(rows, "INR", "INR", "2026-05-05")?.rate).toBe(10_000_000_000n);
  });
});

describe("account details", () => {
  it("normalises loan details and rejects out-of-range values", () => {
    const d = parseAccountDetails("loan", { rateBp: 850, termMonths: 240 });
    expect(d).toMatchObject({ rateBp: 850, termMonths: 240, rateType: "fixed", rateChanges: [] });
    expect(() => parseAccountDetails("loan", { rateBp: 20000 })).toThrow();
    expect(() => parseAccountDetails("loan", { termMonths: 0 })).toThrow();
  });

  it("refuses details on a kind that has none", () => {
    expect(parseAccountDetails("bank", {})).toEqual({});
    expect(() => parseAccountDetails("bank", { rateBp: 5 })).toThrow();
  });
});
