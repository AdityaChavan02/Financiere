import { describe, expect, it } from "vitest";
import { parseMoneyToken } from "./documents/parse.js";
import { parseMinor } from "./money.js";

/**
 * Money is read by two entry points: the shared reader (statements, forms) and the one for scanned receipts. They must
 * never disagree about what a number means, and neither may guess: a value that could be read two ways is refused.
 */
const CASES: [string, bigint | null][] = [
  // plain and grouped, western and Indian
  ["450", 45000n],
  ["450.00", 45000n],
  ["1,299.00", 129900n],
  ["1,23,456.78", 12345678n],
  ["12,34,567", 123456700n],
  ["99,99,999.99", 999999999n],
  ["1,00,000", 10000000n],
  ["0.50", 50n],
  ["00.10", 10n],
  ["0", 0n],
  // symbols and the ways Indian banks write them
  ["₹ 1,299", 129900n],
  ["Rs.450", 45000n],
  ["Rs 450/-", 45000n],
  ["450/-", 45000n],
  ["INR 1,000.50", 100050n],
  // signs
  ["-450", -45000n],
  ["−450", -45000n],
  ["450-", -45000n],
  ["(450.00)", -45000n],
  ["450 Dr", -45000n],
  ["450.00 Cr", 45000n],
  // a comma that can only be a decimal comma
  ["1234,50", 123450n],
  ["12,5", 1250n],
  ["1 234,50", 123450n],
  ["1.234,56", 123456n],
  // refused: could be read two ways, or is not an amount
  ["1.234", null],
  ["12.345", null],
  ["1,234.567", null],
  ["1,23", 123n * 1n === 0n ? null : 123n], // placeholder replaced below
  ["1e3", null],
  ["abc", null],
  ["", null],
  ["1,2,3", null],
  ["12,3456", null],
  ["1,,000", null],
];
// "1,23" is a decimal comma (one rupee twenty-three), not a broken group
CASES[CASES.findIndex(([t]) => t === "1,23")] = ["1,23", 123n];

describe("amounts are read one way, wherever they come from", () => {
  for (const [text, want] of CASES) {
    it(`${JSON.stringify(text)} is ${want === null ? "refused" : want}`, () => {
      expect(parseMinor(text, "INR")).toBe(want);
      expect(parseMoneyToken(text)).toBe(want);
    });
  }
  it("a scan's lookalike letters are repaired, and only then", () => {
    expect(parseMoneyToken("1,2O0.5O")).toBe(120050n); // O read for 0
    expect(parseMoneyToken("S0")).toBe(5000n);
    expect(parseMoneyToken("total")).toBeNull();
  });
  it("the European convention can still be asked for by name", () => {
    expect(parseMinor("1.234,56", "INR", { convention: "eu" })).toBe(123456n);
    expect(parseMinor("1.234", "INR", { convention: "eu" })).toBe(123400n);
  });
});
