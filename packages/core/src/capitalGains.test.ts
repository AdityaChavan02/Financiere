import { describe, expect, it } from "vitest";
import { estimateCapitalGains, type GainLot, gainRule } from "./capitalGains.js";

const lot = (o: Partial<GainLot> & { gainMinor: bigint }): GainLot => ({
  subClass: "stock",
  assetClass: "equity",
  acquired: "2025-01-10",
  sold: "2026-06-01",
  ...o,
});
const EXEMPT = 125_000_00n; // ₹1.25 lakh in paise

describe("gainRule", () => {
  it("tells equity, post-2023 debt funds, crypto and the rest apart", () => {
    expect(gainRule("stock", "equity", "2020-01-01")).toBe("equity");
    expect(gainRule("mutual_fund", "equity", "2020-01-01")).toBe("equity");
    expect(gainRule("mutual_fund", "fixed_income", "2023-04-01")).toBe("slab_always");
    expect(gainRule("mutual_fund", "fixed_income", "2023-03-31")).toBe("other");
    expect(gainRule("etf", "commodity", "2024-01-01")).toBe("other");
    expect(gainRule("cryptocurrency", "alternative_investment", "2024-01-01")).toBe("vda");
  });
});

describe("estimateCapitalGains", () => {
  it("taxes long-term equity at 12.5% above the exemption and short-term at 20%", () => {
    const e = estimateCapitalGains(
      [lot({ gainMinor: 300_000_00n }), lot({ acquired: "2026-03-01", gainMinor: 50_000_00n })],
      EXEMPT,
    );
    expect(e.equityLongMinor).toBe(300_000_00n);
    expect(e.exemptMinor).toBe(EXEMPT);
    // 12.5% of (3,00,000 - 1,25,000) = 21,875; 20% of 50,000 = 10,000
    expect(e.taxMinor).toBe(21_875_00n + 10_000_00n);
  });

  it("holds a year and a day for equity, two years for unlisted fund units", () => {
    const eq = estimateCapitalGains(
      [lot({ acquired: "2025-06-01", sold: "2026-06-01", gainMinor: 100_000_00n })],
      EXEMPT,
    );
    expect(eq.equityShortMinor).toBe(100_000_00n);
    const unlisted = estimateCapitalGains(
      [
        lot({
          subClass: "mutual_fund",
          assetClass: "fixed_income",
          acquired: "2022-01-01",
          sold: "2023-12-31",
          gainMinor: 10_000_00n,
        }),
      ],
      EXEMPT,
    );
    expect(unlisted.slabMinor).toBe(10_000_00n);
  });

  it("sets a short-term loss off long-term gains, but a long-term loss only off long-term gains", () => {
    const a = estimateCapitalGains(
      [lot({ acquired: "2026-03-01", gainMinor: -40_000_00n }), lot({ gainMinor: 200_000_00n })],
      EXEMPT,
    );
    expect(a.equityLongMinor).toBe(160_000_00n);
    expect(a.carriedLossMinor).toBe(0n);
    const b = estimateCapitalGains(
      [lot({ gainMinor: -40_000_00n }), lot({ acquired: "2026-03-01", gainMinor: 30_000_00n })],
      EXEMPT,
    );
    expect(b.equityShortMinor).toBe(30_000_00n); // untouched
    expect(b.carriedLossMinor).toBe(40_000_00n);
    expect(b.taxMinor).toBe(6_000_00n);
  });

  it("taxes crypto at 30% and lets no loss reduce it", () => {
    const e = estimateCapitalGains(
      [
        lot({ subClass: "cryptocurrency", assetClass: "alternative_investment", gainMinor: 100_000_00n }),
        lot({ subClass: "cryptocurrency", assetClass: "alternative_investment", gainMinor: -60_000_00n }),
      ],
      EXEMPT,
    );
    expect(e.vdaMinor).toBe(100_000_00n);
    expect(e.taxMinor).toBe(30_000_00n);
  });

  it("flags equity bought before February 2018", () => {
    const e = estimateCapitalGains([lot({ acquired: "2017-05-01", gainMinor: 500_000_00n })], EXEMPT);
    expect(e.stepUpLots).toBe(1);
  });
});
