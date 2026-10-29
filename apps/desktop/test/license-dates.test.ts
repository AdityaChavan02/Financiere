import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script module with no type declarations
import { endDay, seatCount } from "../scripts/license-dates.mjs";

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe("the end of a licence", () => {
  it("has no end unless one is asked for", () => {
    expect(endDay(at("2026-10-29"), undefined, undefined)).toBeUndefined();
  });
  it("three months for a tester, counted in calendar months", () => {
    expect(endDay(at("2026-10-29"), "3", undefined)).toBe("2027-01-29");
    expect(endDay(at("2026-10-01"), "3", undefined)).toBe("2027-01-01");
    expect(endDay(at("2026-12-15"), "12", undefined)).toBe("2027-12-15");
  });
  it("a day that does not exist in the later month ends on that month's last day", () => {
    expect(endDay(at("2026-08-31"), "6", undefined)).toBe("2027-02-28");
    expect(endDay(at("2027-08-31"), "6", undefined)).toBe("2028-02-29"); // 2028 is a leap year
    expect(endDay(at("2026-11-30"), "3", undefined)).toBe("2027-02-28");
  });
  it("takes an explicit day only when it is a real one", () => {
    expect(endDay(at("2026-10-29"), undefined, "2027-06-30")).toBe("2027-06-30");
    for (const bad of ["2027-02-30", "2027-13-01", "30/06/2027", "2027-6-30", "soon", ""])
      expect(() => endDay(at("2026-10-29"), undefined, bad), bad).toThrow(/real date/);
  });
  it("refuses a month count that is not a whole number of one or more", () => {
    for (const bad of ["0", "-3", "2.5", "three", "", "1000"])
      expect(() => endDay(at("2026-10-29"), bad, undefined), bad).toThrow(/months/);
  });
});

describe("seats", () => {
  it("are a whole number from one, or nothing", () => {
    expect(seatCount(undefined)).toBeUndefined();
    expect(seatCount("4")).toBe(4);
    for (const bad of ["0", "-1", "2.5", "four", ""]) expect(() => seatCount(bad), bad).toThrow(/seats/);
  });
});
