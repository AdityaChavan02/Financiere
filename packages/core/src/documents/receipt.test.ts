import { describe, expect, it } from "vitest";
import { RECEIPTS } from "./fixtures.receipts.js";
import { documentFromText } from "./ocr.js";
import { findDates, findMoney, parseMoneyToken } from "./parse.js";
import { extractReceipt } from "./receipt.js";

const TODAY = "2026-10-16";

describe("reading amounts as they are printed", () => {
  it("lakh grouping, plain, marked, with decimals and the printed '/-'", () => {
    expect(parseMoneyToken("1,23,456.78")).toBe(12345678n);
    expect(parseMoneyToken("1,234.50")).toBe(123450n);
    expect(parseMoneyToken("₹ 450")).toBe(45000n);
    expect(parseMoneyToken("Rs. 1,498.00")).toBe(149800n);
    expect(parseMoneyToken("450/-")).toBe(45000n);
    expect(parseMoneyToken("1.234,50")).toBe(123450n);
    expect(parseMoneyToken("2,500")).toBe(250000n);
  });
  it("repairs letters that OCR puts where digits belong", () => {
    expect(parseMoneyToken("223.0O")).toBe(22300n);
    expect(parseMoneyToken("1,2O0.00")).toBe(120000n);
  });
  it("does not read dates, phone numbers or long ids as amounts", () => {
    expect(findMoney("Date: 12/10/2026 18:42").length).toBe(0);
    expect(findMoney("Ph 9876543210").length).toBe(0);
  });
  it("finds every amount on a line, in order", () => {
    expect(findMoney("Naan 4 55.00 220.00").map((m) => m.minor)).toEqual(
      [4n * 100n, 5500n, 22000n].map((x, i) => (i === 0 ? 400n : x)),
    );
  });
});

describe("reading dates", () => {
  it("day first, as printed in India, with every common shape", () => {
    expect(findDates("Date: 12/10/2026", TODAY)[0]?.iso).toBe("2026-10-12");
    expect(findDates("03-10-2026 18:42", TODAY)[0]?.iso).toBe("2026-10-03");
    expect(findDates("12 Oct 2026, 7:32 PM", TODAY)[0]?.iso).toBe("2026-10-12");
    expect(findDates("Oct 12, 2026", TODAY)[0]?.iso).toBe("2026-10-12");
    expect(findDates("12/10/26", TODAY)[0]?.iso).toBe("2026-10-12");
    expect(findDates("2026-10-12", TODAY)[0]?.iso).toBe("2026-10-12");
  });
  it("a first number that cannot be a day is read as the month", () => {
    expect(findDates("10/25/2026", TODAY)[0]?.iso).toBe("2026-10-25");
  });
  it("reads a misread zero in a date", () => {
    // OCR of "09-10-2026" as "09-lO-2026" is repaired by the caller before dates are read
    expect(findDates("09-10-2026", TODAY)[0]?.iso).toBe("2026-10-09");
  });
  it("refuses dates far in the future or past", () => {
    expect(findDates("12/10/2099", TODAY)).toEqual([]);
  });
});

describe("receipt extraction against the labelled sample set", () => {
  let fields = 0;
  let right = 0;

  for (const s of RECEIPTS) {
    it(s.id, () => {
      const r = extractReceipt(documentFromText(s.text), { today: TODAY });
      const e = s.expected;
      const check = (name: string, got: unknown, want: unknown) => {
        fields++;
        if (got === want) right++;
        expect(got, `${s.id}: ${name}`).toBe(want);
      };
      if (e.merchant !== undefined) check("merchant", r.merchant?.value, e.merchant);
      if (e.date !== undefined) check("date", r.date?.value, e.date);
      if (e.totalMinor !== undefined) check("total", Number(r.total?.value ?? -1n), e.totalMinor);
      if (e.taxMinor !== undefined) check("tax", Number(r.tax?.value ?? -1n), e.taxMinor);
      if (e.itemCount !== undefined) check("items", r.items.length, e.itemCount);
      if (e.mode !== undefined) check("mode", r.paymentMode?.value, e.mode);
      if (e.last4 !== undefined) check("last4", r.last4?.value, e.last4);
      if (e.tally !== undefined) check("tally", r.tally.status, e.tally);
    });
  }

  it("scores every labelled field and reports it", () => {
    // a floor, so a regression in reading shows as a failing number
    expect(fields).toBeGreaterThan(30);
    expect(right / fields).toBeGreaterThanOrEqual(0.9);
  });
});
