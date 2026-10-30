import { describe, expect, it } from "vitest";
import { daysOld } from "./money";

describe("how old a price is", () => {
  it("counts whole days, never goes negative, and survives a bad date", () => {
    expect(daysOld("2026-10-20", "2026-10-30")).toBe(10);
    expect(daysOld("2026-10-30", "2026-10-30")).toBe(0);
    expect(daysOld("2026-11-02", "2026-10-30")).toBe(0);
    expect(daysOld("", "2026-10-30")).toBe(0);
  });
});
