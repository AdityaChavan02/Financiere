import { describe, expect, it } from "vitest";
import { lowestPoint } from "../src/routes/home.js";

describe("lowest point ahead", () => {
  const today = "2026-11-01";
  it("finds the dip before the salary lands, not just the balance at the end", () => {
    const moves = [
      { on: "2026-11-05", delta: -60_000n }, // rent
      { on: "2026-11-10", delta: -50_000n }, // card
      { on: "2026-11-28", delta: 200_000n }, // salary
    ];
    // 100,000 - 60,000 = 40,000, then - 50,000 = -10,000: the low is on the 10th, although the month ends well above it
    expect(lowestPoint(100_000n, moves, today, 30)).toEqual({
      lowestMinor: "-10000",
      lowestOn: "2026-11-10",
    });
  });
  it("counts payments before income on the same day, so a tight day is not hidden", () => {
    const moves = [
      { on: "2026-11-03", delta: 100_000n },
      { on: "2026-11-03", delta: -150_000n },
    ];
    expect(lowestPoint(80_000n, moves, today, 7)).toEqual({ lowestMinor: "-70000", lowestOn: "2026-11-03" });
    expect(lowestPoint(80_000n, [...moves].reverse(), today, 7).lowestMinor).toBe("-70000");
  });
  it("only looks as far as the window, and counts today when nothing dips", () => {
    const moves = [{ on: "2026-12-20", delta: -500_000n }];
    expect(lowestPoint(100_000n, moves, today, 30)).toEqual({ lowestMinor: "100000", lowestOn: today });
    expect(lowestPoint(100_000n, moves, today, 60).lowestMinor).toBe("-400000");
  });
  it("an overdue bill is taken off today", () => {
    expect(lowestPoint(100_000n, [{ on: today, delta: -30_000n }], today, 7)).toEqual({
      lowestMinor: "70000",
      lowestOn: today,
    });
  });
});
