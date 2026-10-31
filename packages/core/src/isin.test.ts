import { describe, expect, it } from "vitest";
import { isValidIsin, readIsin } from "./isin.js";

describe("ISIN check digit", () => {
  it("accepts real ISINs", () => {
    for (const isin of ["INE002A01018", "US0378331005", "INF846K01DP8", "IN0020230010", "GB0002634946"])
      expect(isValidIsin(isin), isin).toBe(true);
  });
  it("rejects a mistyped character, a wrong length and lower case", () => {
    expect(isValidIsin("INE002A01019")).toBe(false);
    expect(isValidIsin("INE002A0101")).toBe(false);
    expect(isValidIsin("ine002a01018")).toBe(false);
    expect(isValidIsin("")).toBe(false);
  });
  it("reads a cell with spaces and lower case, and gives nothing for a bad one", () => {
    expect(readIsin(" ine 002a01018 ")).toBe("INE002A01018");
    expect(readIsin("INE002A01019")).toBe("");
  });
});
