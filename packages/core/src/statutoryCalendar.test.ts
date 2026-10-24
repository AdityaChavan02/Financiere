import { describe, expect, it } from "vitest";
import type { IsoDate } from "./dates.js";
import { STATUTORY_CALENDAR, statutoryReminders } from "./statutoryCalendar.js";

const on = (d: string) => d as IsoDate;

describe("the statutory calendar", () => {
  it("every row is marked as awaiting a CA's review and names where it comes from", () => {
    for (const e of STATUTORY_CALENDAR) {
      expect(e.needsCaReview).toBe(true);
      expect(e.source.length).toBeGreaterThan(5);
    }
  });

  it("shows the advance-tax instalment as the date nears, only to a taxpayer", () => {
    const near = statutoryReminders(on("2026-06-01"), ["taxpayer"], 30, 7);
    expect(near.map((r) => r.id)).toContain("advance-tax-q1");
    expect(near.find((r) => r.id === "advance-tax-q1")?.dueOn).toBe("2026-06-15");
    expect(statutoryReminders(on("2026-06-01"), [], 30, 7).map((r) => r.id)).not.toContain("advance-tax-q1");
  });

  it("shows the return date well ahead to everyone, and keeps a just-passed date visible", () => {
    expect(statutoryReminders(on("2026-06-20"), [], 30, 7).map((r) => r.id)).toContain("itr-due");
    expect(statutoryReminders(on("2026-06-20"), ["taxpayer"], 5, 7).map((r) => r.id)).toContain(
      "advance-tax-q1",
    );
  });

  it("gives the 80C reminder a long lead before 31 March and each year its own key", () => {
    const r = statutoryReminders(on("2027-02-20"), ["taxpayer"], 30, 7).find(
      (x) => x.id === "tax-saving-year-end",
    );
    expect(r?.key).toBe("tax-saving-year-end:2027-03-31");
  });

  it("GST dates come every month, for businesses only", () => {
    const b = statutoryReminders(on("2026-05-05"), ["business"], 30, 0).filter((r) => r.id === "gstr3b");
    expect(b.map((r) => r.dueOn)).toEqual(["2026-05-20"]);
    expect(
      statutoryReminders(on("2026-05-05"), ["taxpayer"], 30, 0).some((r) => r.id.startsWith("gstr")),
    ).toBe(false);
  });
});
