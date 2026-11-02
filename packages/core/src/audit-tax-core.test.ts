/**
 * Audit of the tax, GST and statutory-date arithmetic (reviewer: tax / business books).
 * Every expected figure below is worked by hand from the rule named beside it, not copied from the code.
 * `it.fails` marks a proven defect: the test asserts the CORRECT behaviour and flips (goes red) when the defect is fixed.
 * Rules checked on 01/11/2026. Anything regulatory is an estimate and needs a CA's sign-off.
 */
import { describe, expect, it } from "vitest";
import { CAPITAL_GAINS_RULES, estimateCapitalGains, type GainLot, gainRule, gainRuleMonths } from "./capitalGains.js";
import { computeInvoice, GST_RATES_BP, parseQuantityMilli } from "./invoicing.js";
import { STATUTORY_CALENDAR, statutoryReminders } from "./statutoryCalendar.js";

const line = (quantityMilli: bigint, unitPriceMinor: bigint, taxRateBp: number) => ({
  description: "x",
  quantityMilli,
  unitPriceMinor,
  taxRateBp,
});

describe("invoice arithmetic, exact paise (hand-worked)", () => {
  it("1 x Rs 1,000.00 at 18%: tax 180.00, total 1,180.00, CGST = SGST = 90.00", () => {
    const t = computeInvoice([line(1000n, 100_000n, 1800)], false);
    expect(t.subtotalMinor).toBe(100_000n);
    expect(t.taxMinor).toBe(18_000n);
    expect(t.totalMinor).toBe(118_000n);
    expect(t.cgstMinor).toBe(9_000n);
    expect(t.sgstMinor).toBe(9_000n);
    expect(t.igstMinor).toBe(0n);
  });

  it("interstate puts all the tax in IGST", () => {
    const t = computeInvoice([line(1000n, 100_000n, 1800)], true);
    expect([t.cgstMinor, t.sgstMinor, t.igstMinor]).toEqual([0n, 0n, 18_000n]);
  });

  it("rounds half-up per line: 1.500 x 333.33 = 499.995 -> 500.00; 0.333 x 100.00 = 33.30, 5% = 1.665 -> 1.67", () => {
    // 1500 x 33333 / 1000 = 49,999.5 paise -> 50,000
    const a = computeInvoice([line(1500n, 33_333n, 1800)], false);
    expect(a.lines[0]?.amountMinor).toBe(50_000n);
    expect(a.lines[0]?.taxMinor).toBe(9_000n);
    // 333 x 10000 / 1000 = 3,330 paise; 3,330 x 5% = 166.5 paise -> 167
    const b = computeInvoice([line(333n, 10_000n, 500)], false);
    expect(b.lines[0]?.amountMinor).toBe(3_330n);
    expect(b.lines[0]?.taxMinor).toBe(167n);
  });

  it("a multi-line invoice: line amounts, per-rate totals and invoice totals all agree", () => {
    // L1 500.00 @18% -> 90.00 ; L2 33.30 @5% -> 1.67 ; L3 10.05 @18% -> 1.809 -> 1.81
    const t = computeInvoice([line(1500n, 33_333n, 1800), line(333n, 10_000n, 500), line(1000n, 1_005n, 1800)], false);
    expect(t.subtotalMinor).toBe(54_335n);
    expect(t.taxMinor).toBe(9_000n + 167n + 181n);
    expect(t.totalMinor).toBe(54_335n + 9_348n);
    // property: sum of line tax == invoice tax == sum of per-rate tax; sum of per-rate taxable == subtotal
    expect(t.lines.reduce((s, l) => s + l.taxMinor, 0n)).toBe(t.taxMinor);
    expect(t.byRate.reduce((s, r) => s + r.taxMinor, 0n)).toBe(t.taxMinor);
    expect(t.byRate.reduce((s, r) => s + r.taxableMinor, 0n)).toBe(t.subtotalMinor);
    expect(t.cgstMinor + t.sgstMinor + t.igstMinor).toBe(t.taxMinor);
    expect(t.byRate.map((r) => r.rateBp)).toEqual([500, 1800]);
  });

  it("property: over 2,000 pseudo-random invoices the parts always add up to the whole", () => {
    let seed = 20261101;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const rates = [...GST_RATES_BP];
    for (let i = 0; i < 2000; i++) {
      const n = 1 + next(6);
      const ls = Array.from({ length: n }, () =>
        line(BigInt(1 + next(20_000)), BigInt(next(5_000_000)), rates[next(rates.length)] as number),
      );
      for (const inter of [false, true]) {
        const t = computeInvoice(ls, inter);
        expect(t.lines.reduce((s, l) => s + l.taxMinor, 0n)).toBe(t.taxMinor);
        expect(t.lines.reduce((s, l) => s + l.amountMinor, 0n)).toBe(t.subtotalMinor);
        expect(t.totalMinor).toBe(t.subtotalMinor + t.taxMinor);
        expect(t.cgstMinor + t.sgstMinor + t.igstMinor).toBe(t.taxMinor);
        expect(t.byRate.reduce((s, r) => s + r.taxMinor, 0n)).toBe(t.taxMinor);
        // each line's tax is within half a paisa of exact tax on its own amount
        for (const l of t.lines) {
          const exact2 = l.amountMinor * BigInt(l.taxRateBp) * 2n; // 2 x exact x 10000
          const diff = l.taxMinor * 20_000n - exact2;
          expect(diff >= -10_000n && diff <= 10_000n).toBe(true);
        }
      }
    }
  });

  it("refuses zero quantity, a negative price and a rate above 100%", () => {
    expect(() => computeInvoice([line(0n, 100n, 1800)], false)).toThrow(RangeError);
    expect(() => computeInvoice([line(1000n, -1n, 1800)], false)).toThrow(RangeError);
    expect(() => computeInvoice([line(1000n, 100n, 10_001)], false)).toThrow(RangeError);
  });

  it("parseQuantityMilli reads 1.5 as 1500 and refuses 0, 1.2345 and text", () => {
    expect(parseQuantityMilli("1.5")).toBe(1500n);
    expect(parseQuantityMilli("0")).toBeNull();
    expect(parseQuantityMilli("1.2345")).toBeNull();
    expect(parseQuantityMilli("abc")).toBeNull();
  });

  it("GST rate list matches GST 2.0 (from 22/09/2025: 5, 18, 40; 12 and 28 kept for older invoices; 0.25 and 3 special)", () => {
    expect([...GST_RATES_BP]).toEqual([0, 25, 300, 500, 1200, 1800, 2800, 4000]);
  });

  // CGST Act s.9 with the rate notifications (1/2017-CT(Rate)): a 18% supply bears central tax 9% AND state tax 9%, each on
  // the taxable value. 10.05 x 9% = 0.9045 -> 0.90 each, so CGST = SGST = 0.90 and tax 1.80. The code rounds the combined
  // 18% (1.809 -> 1.81) and halves it with the odd paisa to SGST: CGST 0.90, SGST 0.91.
  it.fails("F-T1 CGST and SGST are equal halves on an intrastate invoice (10.05 at 18%: 0.90 + 0.90, not 0.90 + 0.91)", () => {
    const t = computeInvoice([line(1000n, 1_005n, 1800)], false);
    expect(t.cgstMinor).toBe(t.sgstMinor);
    expect(t.cgstMinor + t.sgstMinor).toBe(t.taxMinor);
  });
});

describe("capital gains estimate, hand-worked (rules after 23/07/2024; Finance (No.2) Act 2024; checked 01/11/2026)", () => {
  const EXEMPT = 125_000_00n; // s.112A exemption, Rs 1.25 lakh in paise
  const lot = (o: Partial<GainLot> & { gainMinor: bigint }): GainLot => ({
    subClass: "stock",
    assetClass: "equity",
    acquired: "2025-01-10",
    sold: "2026-06-01",
    ...o,
  });
  const lt = (gainRupees: number) => lot({ gainMinor: BigInt(gainRupees) * 100n });

  it("rates and thresholds in the rule table", () => {
    expect(CAPITAL_GAINS_RULES.equityShortBp).toBe(2000); // s.111A 20%
    expect(CAPITAL_GAINS_RULES.equityLongBp).toBe(1250); // s.112A 12.5%
    expect(CAPITAL_GAINS_RULES.otherLongBp).toBe(1250); // s.112 12.5% without indexation
    expect(CAPITAL_GAINS_RULES.vdaBp).toBe(3000); // s.115BBH 30%
    expect(CAPITAL_GAINS_RULES.equityLongExemptRupees).toBe(125_000);
  });

  it("long-term equity gain: Rs 1,24,999, exactly Rs 1,25,000 and Rs 1,25,001 (one rupee either side of the exemption)", () => {
    expect(estimateCapitalGains([lt(124_999)], EXEMPT).taxMinor).toBe(0n);
    expect(estimateCapitalGains([lt(125_000)], EXEMPT).taxMinor).toBe(0n);
    const over = estimateCapitalGains([lt(125_001)], EXEMPT);
    // 12.5% of Re 1 = 12.5 paise; the code truncates to 12. Within one paisa of exact.
    expect(over.exemptMinor).toBe(EXEMPT);
    expect(over.taxMinor === 12n || over.taxMinor === 13n).toBe(true);
    // Rs 4,00,000: 12.5% of (4,00,000 - 1,25,000) = 34,375.00
    expect(estimateCapitalGains([lt(400_000)], EXEMPT).taxMinor).toBe(34_375_00n);
  });

  it("short-term equity at 20%: Rs 1,00,000 -> Rs 20,000; no exemption applies", () => {
    const e = estimateCapitalGains([lot({ acquired: "2026-03-01", gainMinor: 100_000_00n })], EXEMPT);
    expect(e.taxMinor).toBe(20_000_00n);
    expect(e.exemptMinor).toBe(0n);
  });

  it("holding period 'more than 12 months' for equity: sale on the anniversary is short, the day after is long", () => {
    const sale = (acquired: string, sold: string) =>
      estimateCapitalGains([lot({ acquired, sold, gainMinor: 1_000_00n })], EXEMPT);
    expect(sale("2025-01-15", "2026-01-15").equityShortMinor).toBe(1_000_00n);
    expect(sale("2025-01-15", "2026-01-16").equityLongMinor).toBe(1_000_00n);
    // leap day: bought 29/02/2024 -> anniversary clamps to 28/02/2025
    expect(sale("2024-02-29", "2025-02-28").equityShortMinor).toBe(1_000_00n);
    expect(sale("2024-02-29", "2025-03-01").equityLongMinor).toBe(1_000_00n);
    // month-end: bought 31/03/2025 -> anniversary 31/03/2026 (financial-year boundary)
    expect(sale("2025-03-31", "2026-03-31").equityShortMinor).toBe(1_000_00n);
    expect(sale("2025-03-31", "2026-04-01").equityLongMinor).toBe(1_000_00n);
    // bought 01/04/2025 (first day of FY 2025-26)
    expect(sale("2025-04-01", "2026-04-01").equityShortMinor).toBe(1_000_00n);
    expect(sale("2025-04-01", "2026-04-02").equityLongMinor).toBe(1_000_00n);
  });

  it("24 months for non-listed units / other assets (s.2(42A) as amended 23/07/2024): 12.5% long, slab if short", () => {
    const mf = (acquired: string, sold: string) =>
      estimateCapitalGains(
        [lot({ subClass: "mutual_fund", assetClass: "commodity", acquired, sold, gainMinor: 1_000_00n })],
        EXEMPT,
      );
    expect(mf("2024-05-31", "2026-05-31").slabMinor).toBe(1_000_00n);
    expect(mf("2024-05-31", "2026-06-01").otherLongMinor).toBe(1_000_00n);
    expect(mf("2024-05-31", "2026-06-01").taxMinor).toBe(125_00n); // 12.5% of 1,000.00
    // a listed ETF (gold ETF) is 12 months
    const etf = estimateCapitalGains(
      [lot({ subClass: "etf", assetClass: "commodity", acquired: "2025-01-15", sold: "2026-01-16", gainMinor: 1_000_00n })],
      EXEMPT,
    );
    expect(etf.otherLongMinor).toBe(1_000_00n);
  });

  it("debt fund bought on/after 01/04/2023 is taxed at slab always (s.50AA); the day before is not", () => {
    expect(gainRule("mutual_fund", "fixed_income", "2023-04-01")).toBe("slab_always");
    expect(gainRule("mutual_fund", "fixed_income", "2023-03-31")).toBe("other");
    expect(gainRuleMonths("slab_always", "mutual_fund")).toBeNull();
    const e = estimateCapitalGains(
      [lot({ subClass: "mutual_fund", assetClass: "fixed_income", acquired: "2023-04-01", sold: "2026-06-01", gainMinor: 5_000_00n })],
      EXEMPT,
    );
    expect(e.slabMinor).toBe(5_000_00n);
    expect(e.taxMinor).toBe(0n); // taxed at slab, so not in this figure
  });

  it("grandfathering flag: equity bought up to 31/01/2018 is flagged, from 01/02/2018 it is not", () => {
    expect(estimateCapitalGains([lot({ acquired: "2018-01-31", gainMinor: 10_000_00n })], EXEMPT).stepUpLots).toBe(1);
    expect(estimateCapitalGains([lot({ acquired: "2018-02-01", gainMinor: 10_000_00n })], EXEMPT).stepUpLots).toBe(0);
  });

  it("loss set-off (ss.70-71): ST loss against LT gain; LT loss never against ST gain; crypto loss against nothing", () => {
    // LT equity +3,00,000, ST equity -50,000: net LT 2,50,000; taxable above 1,25,000 = 1,25,000 x 12.5% = 15,625
    const a = estimateCapitalGains([lt(300_000), lot({ acquired: "2026-03-01", gainMinor: -50_000_00n })], EXEMPT);
    expect(a.equityLongMinor).toBe(250_000_00n);
    expect(a.taxMinor).toBe(15_625_00n);
    // LT loss -40,000 with ST gain +30,000: ST gain stays taxable (20% = 6,000); loss carried forward
    const b = estimateCapitalGains([lt(-40_000), lot({ acquired: "2026-03-01", gainMinor: 30_000_00n })], EXEMPT);
    expect(b.taxMinor).toBe(6_000_00n);
    expect(b.carriedLossMinor).toBe(40_000_00n);
    // crypto: +1,00,000 and -60,000 -> 30% of 1,00,000 only (s.115BBH, s.115BBH(2): no set-off)
    const vda = (g: number) =>
      lot({ subClass: "cryptocurrency", assetClass: "alternative_investment", gainMinor: BigInt(g) * 100n });
    const c = estimateCapitalGains([vda(100_000), vda(-60_000)], EXEMPT);
    expect(c.taxMinor).toBe(30_000_00n);
    // a crypto loss also does not reduce an equity gain
    const d = estimateCapitalGains([vda(-60_000), lot({ acquired: "2026-03-01", gainMinor: 10_000_00n })], EXEMPT);
    expect(d.taxMinor).toBe(2_000_00n);
  });

  it("exemption is applied once to the net long-term equity gain, after set-off", () => {
    // LT equity 1,50,000 and LT other -30,000: net 1,20,000 is inside the exemption -> tax 0
    const e = estimateCapitalGains(
      [lt(150_000), lot({ subClass: "bond", assetClass: "fixed_income", acquired: "2020-01-01", gainMinor: -30_000_00n })],
      EXEMPT,
    );
    expect(e.equityLongMinor).toBe(120_000_00n);
    expect(e.taxMinor).toBe(0n);
  });

  it("empty and zero-gain lots give zero", () => {
    expect(estimateCapitalGains([], EXEMPT).taxMinor).toBe(0n);
    expect(estimateCapitalGains([lt(0)], EXEMPT).taxMinor).toBe(0n);
  });
});

describe("statutory calendar against the rules (checked 01/11/2026; every row still needs CA sign-off)", () => {
  // Independent table written from the statute: id -> [month, day]
  const expected: Record<string, [number, number]> = {
    "advance-tax-q1": [6, 15],
    "advance-tax-q2": [9, 15],
    "advance-tax-q3": [12, 15],
    "advance-tax-q4": [3, 15],
    form16: [6, 15],
    "itr-due": [7, 31],
    "itr-due-audit": [10, 31],
    "tax-saving-year-end": [3, 31],
    "tds-return-q1": [7, 31],
    "tds-return-q2": [10, 31],
    "tds-return-q3": [1, 31],
    "tds-return-q4": [5, 31],
  };

  it("yearly dates match the statute table", () => {
    for (const [id, [m, d]] of Object.entries(expected)) {
      const e = STATUTORY_CALENDAR.find((x) => x.id === id);
      expect(e?.rule, id).toEqual({ type: "yearly", month: m, day: d });
    }
  });

  it("monthly GST returns are 11th and 20th", () => {
    expect(STATUTORY_CALENDAR.find((x) => x.id === "gstr1")?.rule).toEqual({ type: "monthly", day: 11 });
    expect(STATUTORY_CALENDAR.find((x) => x.id === "gstr3b")?.rule).toEqual({ type: "monthly", day: 20 });
  });

  it("financial-year boundary: the 31/03 reminder is shown on 31/03, and the next year's one is a different key", () => {
    const on31 = statutoryReminders("2027-03-31", ["taxpayer"], 0, 0).filter((r) => r.id === "tax-saving-year-end");
    expect(on31.map((r) => r.key)).toEqual(["tax-saving-year-end:2027-03-31"]);
    const apr1 = statutoryReminders("2027-04-01", ["taxpayer"], 0, 0).filter((r) => r.id === "tax-saving-year-end");
    expect(apr1).toEqual([]);
    const lookahead = statutoryReminders("2027-02-14", ["taxpayer"], 0, 0).filter((r) => r.id === "tax-saving-year-end");
    expect(lookahead.map((r) => r.dueOn)).toEqual(["2027-03-31"]); // 45-day lead reaches 31/03 from 14/02
  });

  it("advance tax instalments across the year, in order", () => {
    const all = statutoryReminders("2026-04-01", ["taxpayer"], 365, 0).filter((r) => r.id.startsWith("advance-tax"));
    expect(all.map((r) => r.dueOn)).toEqual(["2026-06-15", "2026-09-15", "2026-12-15", "2027-03-15"]);
  });

  it("leap year: a window containing 29/02/2028 does not break monthly dates", () => {
    const r = statutoryReminders("2028-02-01", ["business"], 60, 0).filter((x) => x.id === "gstr3b");
    expect(r.map((x) => x.dueOn)).toEqual(["2028-02-20", "2028-03-20"]);
  });

  // Income-tax Rules 1962 r.30(2)(a): tax deducted in March is paid by 30 April, not 7 April (renumbered under the
  // Income-tax Rules 2026; the date is unchanged). The table has only "7th of every month", so 07/04 is wrongly offered
  // for March deductions and 30/04 never appears.
  it.fails("F-T9 TDS on March deductions is due 30 April, not 07 April", () => {
    const apr = statutoryReminders("2027-04-01", ["business"], 30, 0).filter((r) => r.id === "tds-deposit");
    expect(apr.map((r) => r.dueOn)).not.toContain("2027-04-07");
    expect(apr.map((r) => r.dueOn)).toContain("2027-04-30");
  });
});
