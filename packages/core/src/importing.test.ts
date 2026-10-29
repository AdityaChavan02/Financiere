import { describe, expect, it } from "vitest";
import type { IsoDate } from "./dates.js";
import { applyFixesToTable } from "./import/analyze.js";
import { deriveOpening, normalizeRows, type ImportRow, verifyRunningBalance } from "./importing.js";

const row = (date: string, amount: number, balance: number | null, line = 1): ImportRow => ({
  line,
  date: date as IsoDate,
  description: "x",
  reference: "",
  amountMinor: BigInt(Math.round(amount * 100)),
  balanceMinor: balance === null ? null : BigInt(Math.round(balance * 100)),
});

describe("deriveOpening: where the account stood before the first transaction", () => {
  it("a first withdrawal is added back to the balance after it", () => {
    const r = deriveOpening([row("2026-04-02", -750, 9250), row("2026-04-03", 2000, 11250)]);
    expect(r).toMatchObject({ ok: true, openingMinor: 1_000_000n, openingDate: "2026-04-01", checked: 1 });
  });

  it("a first deposit is taken off the balance after it", () => {
    const r = deriveOpening([row("2026-04-02", 1000, 11000), row("2026-04-03", -500, 10500)]);
    expect(r).toMatchObject({ ok: true, openingMinor: 1_000_000n });
  });

  it("reads a statement that lists the newest transaction first", () => {
    const r = deriveOpening([row("2026-04-03", 2000, 11250), row("2026-04-02", -750, 9250)]);
    expect(r).toMatchObject({
      ok: true,
      openingMinor: 1_000_000n,
      openingDate: "2026-04-01",
      newestFirst: true,
    });
  });

  it("a card statement that shows what is owed as a positive number gives a negative opening balance", () => {
    // owed 4,000 before; a 1,000 purchase makes it 5,000 on the statement; a 300 payment makes it 4,700
    const r = deriveOpening([row("2026-04-02", -1000, 5000), row("2026-04-05", 300, 4700)]);
    expect(r).toMatchObject({ ok: true, openingMinor: -400_000n, owedShownPositive: true });
  });

  it("the opening date is the day before the earliest transaction, across month and year ends", () => {
    const date = (d: string) => {
      const r = deriveOpening([row(d, 100, 600)]);
      return r.ok ? r.openingDate : null;
    };
    expect(date("2026-03-01")).toBe("2026-02-28");
    expect(date("2024-03-01")).toBe("2024-02-29");
    expect(date("2026-01-01")).toBe("2025-12-31");
  });

  it("without a balance column there is nothing to work from", () => {
    expect(deriveOpening([row("2026-04-02", -750, null)])).toEqual({ ok: false, reason: "no-balance" });
    expect(deriveOpening([])).toEqual({ ok: false, reason: "no-balance" });
  });

  it("refuses rows whose balances do not follow from their amounts in any reading", () => {
    // a dropped row between the two: 9,250 + 2,000 is not 12,000
    const r = deriveOpening([row("2026-04-02", -750, 9250), row("2026-04-03", 2000, 12000)]);
    expect(r).toEqual({ ok: false, reason: "does-not-reconcile" });
  });

  it("a row with no printed balance still moves the money for the rows after it", () => {
    const rows = (last: number) => [
      row("2026-04-02", -750, 9250),
      row("2026-04-03", 100, null),
      row("2026-04-04", 1900, last),
    ];
    expect(deriveOpening(rows(11250))).toMatchObject({ ok: true, openingMinor: 1_000_000n, checked: 1 });
    expect(deriveOpening(rows(11150))).toEqual({ ok: false, reason: "does-not-reconcile" });
  });
});

describe("verifyRunningBalance reads either order", () => {
  const oldestFirst = [row("2026-04-02", -750, 9250), row("2026-04-03", 2000, 11250)];

  it("accepts a statement listed newest first as well as oldest first", () => {
    expect(verifyRunningBalance(oldestFirst).ok).toBe(true);
    expect(verifyRunningBalance([...oldestFirst].reverse()).ok).toBe(true);
  });

  it("still refuses balances that do not follow from the amounts in either order", () => {
    const broken = [row("2026-04-02", -750, 9250), row("2026-04-03", 2000, 12000)];
    expect(verifyRunningBalance(broken).ok).toBe(false);
    expect(verifyRunningBalance([...broken].reverse()).ok).toBe(false);
  });
});

describe("normalizeRows ignores non-transaction description and masked rows", () => {
  const mapping = { date: 0, description: 1, amount: 2 } as const;

  it("does not report page text with no amount as an unreadable date", () => {
    const result = normalizeRows(
      [
        ["Date", "Narration", "Amount"],
        ["09/10/26", "UPI-SWIGGY", "-120.00"],
        ["Account details", "Masked account number", ""],
      ],
      0,
      mapping,
      "INR",
    );
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });

  it("skips masked cover rows whose date and amount cells contain asterisks", () => {
    const result = normalizeRows(
      [
        ["Date", "Narration", "Amount"],
        ["********", "************************", "********"],
        ["09/10/26", "UPI-SWIGGY", "-120.00"],
      ],
      0,
      mapping,
      "INR",
    );
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toEqual([]);
  });
});

describe("normalizeRows stops at the statement summary block", () => {
  it("does not read the summary numbers or counts under it as transactions", () => {
    const result = normalizeRows(
      [
        ["Date", "Narration", "Amount"],
        ["09/10/26", "UPI-SWIGGY", "-120.00"],
        ["", "", ""],
        ["STATEMENT SUMMARY  :-", "", ""],
        ["Opening Balance", "Debits", "Credits"],
        ["515839.16", "27331.09", "28350"],
        ["", "Dr Count", "Cr Count"],
        ["", "61", "1"],
      ],
      0,
      { date: 0, description: 1, amount: 2 },
      "INR",
    );
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toEqual([]);
    expect(result.issues).toEqual([]);
  });
});

describe("normalizeRows ignores page furniture", () => {
  const mapping = { date: 0, description: 1, amount: 2 } as const;
  it("skips a row of column numbers and does not glue printed-on or branch lines onto a narration", () => {
    const result = normalizeRows(
      [
        ["Date", "Narration", "Amount"],
        ["1", "2", "3"],
        ["09/10/26", "UPI-SWIGGY", "-120.00"],
        ["Generated on 25/10/2026 14:22:07", "", ""],
        ["Branch: MG Road Branch, Bengaluru 560001", "", ""],
        ["10/10/26", "UPI-ZOMATO", "-80.00"],
      ],
      0,
      mapping,
      "INR",
      { wrapContinuations: true },
    );
    expect(result.rows.map((r) => r.description)).toEqual(["UPI-SWIGGY", "UPI-ZOMATO"]);
    expect(result.errors).toEqual([]);
  });
});

describe("a row with an amount but no date is settled by the person's choice", () => {
  const mapping = { date: 0, description: 1, amount: 2 } as const;
  const table = [
    ["Date", "Narration", "Amount"],
    ["09/10/26", "UPI-SWIGGY", "-120.00"],
    ["", "UPI-CHAI POINT", "-30.00"],
    ["10/10/26", "UPI-ZOMATO", "-80.00"],
  ];

  it("is flagged as blocking and offers the previous date, the next date, a typed date, or skipping it", () => {
    const res = normalizeRows(table, 0, mapping, "INR");
    const issue = res.issues.find((i) => i.blocking);
    expect(issue?.line).toBe(3);
    expect(issue?.options.map((o) => o.action)).toEqual(
      expect.arrayContaining(["use-previous-date", "use-next-date", "enter-value", "skip-row"]),
    );
  });

  it("is read with the previous row's date once the person chooses it, with nothing left to settle", () => {
    const fixed = applyFixesToTable(table, mapping, [{ line: 3, action: "use-previous-date" }]);
    const res = normalizeRows(fixed, 0, mapping, "INR");
    expect(res.issues.filter((i) => i.blocking)).toEqual([]);
    expect(res.rows.map((r) => [r.date, r.description])).toEqual([
      ["2026-10-09", "UPI-SWIGGY"],
      ["2026-10-09", "UPI-CHAI POINT"],
      ["2026-10-10", "UPI-ZOMATO"],
    ]);
  });

  it("is read with a typed date, or left out when the person skips it", () => {
    const typed = normalizeRows(
      applyFixesToTable(table, mapping, [{ line: 3, action: "enter-value", field: "date", value: "09/10/2026" }]),
      0,
      mapping,
      "INR",
    );
    expect(typed.rows[1]?.date).toBe("2026-10-09");
    const skipped = normalizeRows(applyFixesToTable(table, mapping, [{ line: 3, action: "skip-row" }]), 0, mapping, "INR");
    expect(skipped.rows.map((r) => r.description)).toEqual(["UPI-SWIGGY", "UPI-ZOMATO"]);
  });
});
