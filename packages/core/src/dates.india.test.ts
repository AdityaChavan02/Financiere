import { describe, expect, it } from "vitest";
import { excelSerialToIso, formatDateIndia, parseDate, parseDateIndia } from "./dates.js";

describe("every date format Indian banks and spreadsheets produce", () => {
  it.each([
    ["03/04/2026", "2026-04-03"],
    ["03-04-2026", "2026-04-03"],
    ["03.04.2026", "2026-04-03"],
    ["3/4/26", "2026-04-03"],
    ["03-Apr-2026", "2026-04-03"],
    ["03 Apr 2026", "2026-04-03"],
    ["03 April 2026", "2026-04-03"],
    ["03Apr2026", "2026-04-03"],
    ["03-APR-26", "2026-04-03"],
    ["Apr 03, 2026", "2026-04-03"],
    ["Apr. 3, 2026", "2026-04-03"],
    ["3rd Apr 2026", "2026-04-03"],
    ["Fri, 03 Apr 2026", "2026-04-03"],
    ["2026-04-03", "2026-04-03"],
    ["2026/04/03", "2026-04-03"],
    ["20260403", "2026-04-03"],
    ["2026-04-03T10:15:00", "2026-04-03"],
    ["2026-04-03T10:15:00Z", "2026-04-03"],
    ["2026-04-03 10:15:00", "2026-04-03"],
    ["03/04/2026 10:15 PM", "2026-04-03"],
    ["  03/04/2026  ", "2026-04-03"],
    ["29/02/2024", "2024-02-29"],
  ])("reads %s", (text, iso) => {
    expect(parseDateIndia(text)).toBe(iso);
  });

  it("refuses anything that is not clearly a date", () => {
    for (const bad of ["", "hello", "31/04/2026", "29/02/2025", "13/13/2026", "1,000.00", "Total", "03/04"]) {
      expect(parseDate(bad), bad).toBeNull();
    }
  });

  it("reads numeric dates day first by default (India), and month first only when told", () => {
    expect(parseDate("04/03/2026")).toBe("2026-03-04");
    expect(parseDate("04/03/2026", { order: "mdy" })).toBe("2026-04-03");
  });
});

describe("Excel serial dates", () => {
  it("converts day numbers to calendar days, ignoring the time of day", () => {
    expect(excelSerialToIso(46115)).toBe("2026-04-03");
    expect(excelSerialToIso(46115.75)).toBe("2026-04-03");
    expect(excelSerialToIso(45292)).toBe("2024-01-01");
    expect(excelSerialToIso(25569)).toBe("1970-01-01");
  });

  it("refuses numbers that cannot be a statement date", () => {
    for (const n of [0, -5, 450, 9550.5, 99999999]) expect(excelSerialToIso(n), String(n)).toBeNull();
  });
});

describe("the Indian display format", () => {
  it("writes DD/MM/YYYY", () => {
    expect(formatDateIndia("2026-04-03")).toBe("03/04/2026");
    expect(formatDateIndia("2024-12-31")).toBe("31/12/2024");
  });

  it("leaves text that is not an ISO date alone", () => {
    expect(formatDateIndia("")).toBe("");
    expect(formatDateIndia("soon")).toBe("soon");
  });

  it("round-trips through the parser", () => {
    for (const iso of ["2026-01-01", "2026-04-03", "2025-12-31", "2024-02-29"]) {
      expect(parseDateIndia(formatDateIndia(iso))).toBe(iso);
    }
  });
});
