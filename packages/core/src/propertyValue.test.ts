import { describe, expect, it } from "vitest";
import { propertyEquityMinor, propertyGrowth } from "./propertyValue.js";

describe("property growth", () => {
  const pts = [
    { on: "2022-01-01", valueMinor: 5_000_000_00n },
    { on: "2024-10-01", valueMinor: 6_200_000_00n },
    { on: "2025-10-01", valueMinor: 6_700_000_00n },
    { on: "2026-10-01", valueMinor: 7_300_000_00n },
  ];
  it("total, last year and compound yearly growth", () => {
    const g = propertyGrowth(pts);
    expect(g.latest?.valueMinor).toBe(7_300_000_00n);
    expect(g.totalChangePct).toBe(46);
    expect(g.yearChangePct).toBe(8.96);
    expect(g.perYearPct).toBeCloseTo(8.4, 0);
  });
  it("says nothing it cannot back: one point, or no point a year old", () => {
    expect(propertyGrowth([pts[0] as never]).totalChangePct).toBeNull();
    expect(propertyGrowth(pts.slice(2)).yearChangePct).toBe(8.96);
    expect(
      propertyGrowth([pts[2] as never, { on: "2026-02-01", valueMinor: 6_800_000_00n }]).yearChangePct,
    ).toBeNull();
    expect(propertyGrowth([]).latest).toBeNull();
  });
  it("short histories give no yearly rate", () => {
    expect(
      propertyGrowth([
        { on: "2026-09-01", valueMinor: 100n },
        { on: "2026-10-01", valueMinor: 120n },
      ]).perYearPct,
    ).toBeNull();
  });
  it("equity is value less what the loan still owes", () => {
    expect(propertyEquityMinor(7_300_000_00n, -2_500_000_00n)).toBe(4_800_000_00n);
    expect(propertyEquityMinor(7_300_000_00n, 0n)).toBe(7_300_000_00n);
    expect(propertyEquityMinor(7_300_000_00n, 100n)).toBe(7_300_000_00n);
    expect(propertyEquityMinor(null, -1n)).toBeNull();
  });
});
