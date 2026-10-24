import { describe, expect, it } from "vitest";
import {
  completedMonths,
  isPastMonth,
  keptMinor,
  nextRepeatDate,
  savingRatePct,
  usualOf,
} from "./definitions.js";

describe("the one set of meanings", () => {
  const f = { incomeMinor: 100_000n, spentMinor: 70_000n, investedMinor: 10_000n };

  it("kept is income less spending, with money put into investments counted as kept", () => {
    expect(keptMinor(f)).toBe(40_000n);
    expect(savingRatePct(f)).toBe(40);
  });

  it("has no saving rate when nothing came in", () => {
    expect(savingRatePct({ ...f, incomeMinor: 0n })).toBeNull();
  });

  it("a month counts as past only once it has ended", () => {
    expect(isPastMonth("2026-03", "2026-04-01")).toBe(true);
    expect(isPastMonth("2026-04", "2026-04-30")).toBe(false);
  });

  it("completed months leave out the month in progress and a half-month start", () => {
    expect(completedMonths("2026-06-15", 3, "2026-01-01")).toEqual(["2026-03", "2026-04", "2026-05"]);
    // data begins on 20 April: April is half a month, so only May counts
    expect(completedMonths("2026-06-15", 3, "2026-04-20")).toEqual(["2026-05"]);
    // data begins on the 2nd: close enough to a whole month
    expect(completedMonths("2026-06-15", 3, "2026-04-02")).toEqual(["2026-04", "2026-05"]);
    expect(completedMonths("2026-06-15", 3, null)).toEqual([]);
  });

  it("usual is the middle month, and nothing at all before the minimum number of months", () => {
    expect(usualOf([100n, 900n, 120n], 3)).toBe(120n);
    expect(usualOf([100n, 200n, 400n, 800n], 3)).toBe(300n);
    expect(usualOf([100n, 200n], 3)).toBeNull();
  });
});

describe("nextRepeatDate", () => {
  it("keeps a month-end reminder on its day instead of drifting to the 28th", () => {
    expect(nextRepeatDate("2026-01-31", "monthly", 31, "2026-01-31")).toBe("2026-02-28");
    expect(nextRepeatDate("2026-02-28", "monthly", 31, "2026-02-28")).toBe("2026-03-31");
  });

  it("jumps to the next real date when it was left undone for months", () => {
    expect(nextRepeatDate("2026-01-15", "monthly", 15, "2026-06-20")).toBe("2026-07-15");
    expect(nextRepeatDate("2026-01-01", "weekly", 1, "2026-02-10")).toBe("2026-02-12");
  });

  it("repeats yearly, and a 29 February reminder falls on the 28th in other years", () => {
    expect(nextRepeatDate("2028-02-29", "yearly", 29, "2028-03-01")).toBe("2029-02-28");
    expect(nextRepeatDate("2026-04-10", "yearly", 10, "2026-04-10")).toBe("2027-04-10");
  });
});
