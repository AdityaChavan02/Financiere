import { describe, expect, it } from "vitest";
import { dueSummary, toastText } from "./due-notify";

const say = (en: string, v?: Record<string, string | number>) => en.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k]));

describe("bill reminders", () => {
  it("counts bills due today and overdue, and leaves expected income out", () => {
    const s = dueSummary({
      comingUp: { items: [{ inDays: 0, kind: "bill" }, { inDays: 0, kind: "income" }, { inDays: 0, kind: "subscription" }, { inDays: 3, kind: "bill" }] },
      overview: { overdueCount: 2 },
    });
    expect(s).toEqual({ today: 2, overdue: 2 });
  });
  it("says only how many, never which bill or how much", () => {
    expect(toastText({ today: 2, overdue: 1 }, say)).toBe("2 bills to pay today, 1 overdue");
    expect(toastText({ today: 0, overdue: 3 }, say)).toBe("3 overdue");
  });
  it("says nothing when nothing is due, or when the data is missing", () => {
    expect(toastText({ today: 0, overdue: 0 }, say)).toBeNull();
    expect(dueSummary(undefined)).toEqual({ today: 0, overdue: 0 });
  });
});
