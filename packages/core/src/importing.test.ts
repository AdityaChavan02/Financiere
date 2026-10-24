import { describe, expect, it } from "vitest";
import type { IsoDate } from "./dates.js";
import { deriveOpening, type ImportRow, verifyRunningBalance } from "./importing.js";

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
