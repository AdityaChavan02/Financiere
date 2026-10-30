import { describe, expect, it } from "vitest";
import { parsePrepayments, prepaymentsToText } from "./loan-facts";

describe("extra payments on a loan, typed one per line", () => {
  it("reads DD/MM/YYYY and an amount, and 'lower' for a lower payment", () => {
    const r = parsePrepayments("15/03/2027 200000\n01/01/2028 50,000 lower\n\n", "INR");
    expect(r).toEqual({
      list: [
        { on: "2027-03-15", amountMinor: "20000000", effect: "shorter-term" },
        { on: "2028-01-01", amountMinor: "5000000", effect: "lower-payment" },
      ],
    });
  });

  it("names the line it cannot read, and a date that does not exist", () => {
    expect(parsePrepayments("next month 5000", "INR")).toMatchObject({ error: expect.stringContaining("next month 5000") });
    expect(parsePrepayments("31/02/2027 5000", "INR")).toMatchObject({ error: expect.stringContaining("does not exist") });
    expect(parsePrepayments("01/02/2027 0", "INR")).toMatchObject({ error: expect.stringContaining("amount") });
  });

  it("round-trips through the form text", () => {
    const text = "15/03/2027 200000\n01/01/2028 50000 lower";
    const r = parsePrepayments(text, "INR");
    expect("list" in r).toBe(true);
    if ("list" in r) {
      const shown = prepaymentsToText(r.list, "INR");
      expect(shown).toContain("15/03/2027 200000");
      expect(parsePrepayments(shown, "INR")).toEqual(r);
    }
  });
});
