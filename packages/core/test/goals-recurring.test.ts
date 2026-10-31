import { describe, expect, it } from "vitest";
import {
  AUTO_CONFIRM_SCORE,
  addDays,
  adjustForWeekend,
  backingShare,
  detectRecurring,
  goalProgress,
  goalStatus,
  type HistoryTx,
  matchScore,
  medianMinor,
  monthlyEquivalentMinor,
  nextAfter,
  occurrences,
  paceMinor,
  payeesAlike,
  pledgeAmountMatches,
  requiredMonthlyMinor,
} from "../src/index.js";

describe("goal backing", () => {
  it("gives an earmark in full, or a pro-rata share when the account is over-earmarked", () => {
    expect(backingShare({ baseMinor: 100_000n, mineMinor: 30_000n, othersFixedMinor: 20_000n })).toBe(
      30_000n,
    );
    // earmarks total 150k on a 100k account: mine 60k of 150k => 40k
    expect(backingShare({ baseMinor: 100_000n, mineMinor: 60_000n, othersFixedMinor: 90_000n })).toBe(
      40_000n,
    );
  });

  it("gives an unallocated goal the remainder, never negative", () => {
    expect(backingShare({ baseMinor: 100_000n, mineMinor: null, othersFixedMinor: 25_000n })).toBe(75_000n);
    expect(backingShare({ baseMinor: 100_000n, mineMinor: null, othersFixedMinor: 150_000n })).toBe(0n);
    expect(backingShare({ baseMinor: -5_000n, mineMinor: 100n, othersFixedMinor: 0n })).toBe(0n);
  });

  it("never shares out more than the balance", () => {
    const base = 100_001n;
    const a = backingShare({ baseMinor: base, mineMinor: 33_333n, othersFixedMinor: 66_667n + 33_333n });
    const b = backingShare({ baseMinor: base, mineMinor: 66_667n, othersFixedMinor: 33_333n + 33_333n });
    const c = backingShare({ baseMinor: base, mineMinor: 33_333n, othersFixedMinor: 66_667n + 33_333n });
    expect(a + b + c).toBeLessThanOrEqual(base);
  });
});

describe("goal progress and status", () => {
  it("caps almost-there at 99 and reaches 100 only when met", () => {
    expect(goalProgress(100_000n, 99_999n, 0n).percent).toBe(99);
    expect(goalProgress(100_000n, 100_000n, 0n)).toMatchObject({ percent: 100, remainingMinor: 0n });
    expect(goalProgress(100_000n, 40_000n, 10_000n)).toMatchObject({ progressMinor: 50_000n, percent: 50 });
    expect(goalProgress(0n, 0n, 0n).percent).toBe(0);
  });

  it("computes the monthly amount needed and judges the pace", () => {
    // 60,000 remaining, 6 months (180 days): 10,000 a month
    expect(requiredMonthlyMinor(6_000_000n, "2026-12-01", "2026-06-04")).toBe(1_000_000n);
    expect(requiredMonthlyMinor(500n, null, "2026-06-04")).toBeNull();
    expect(requiredMonthlyMinor(500n, "2026-06-01", "2026-06-04")).toBe(500n); // already past due: all of it
    expect(paceMinor(30_000n)).toBe(10_000n);
    expect(paceMinor(-4n)).toBe(-1n);
    const base = { kind: "one_off" as const, completed: false };
    expect(goalStatus({ ...base, remainingMinor: 0n, requiredMonthlyMinor: 5n, paceMinor: 0n })).toBe(
      "reached",
    );
    expect(goalStatus({ ...base, remainingMinor: 9n, requiredMonthlyMinor: null, paceMinor: 0n })).toBe(
      "no_target_date",
    );
    expect(goalStatus({ ...base, remainingMinor: 9n, requiredMonthlyMinor: 100n, paceMinor: 100n })).toBe(
      "on_track",
    );
    expect(goalStatus({ ...base, remainingMinor: 9n, requiredMonthlyMinor: 101n, paceMinor: 100n })).toBe(
      "behind",
    );
    expect(
      goalStatus({
        kind: "maintained",
        completed: false,
        remainingMinor: 5n,
        requiredMonthlyMinor: null,
        paceMinor: 0n,
      }),
    ).toBe("depleted");
  });

  it("takes the median, and matches pledges within fifty paise or one percent", () => {
    expect(medianMinor([5n, 1n, 3n])).toBe(3n);
    expect(medianMinor([1n, 3n])).toBe(2n);
    expect(medianMinor([])).toBe(0n);
    expect(pledgeAmountMatches(100_000n, 100_050n, 2)).toBe(true); // 0.50
    expect(pledgeAmountMatches(100_000n, 100_800n, 2)).toBe(true); // 0.8%
    expect(pledgeAmountMatches(100_000n, 102_000n, 2)).toBe(false);
    expect(pledgeAmountMatches(1_000n, 1_001n, 0)).toBe(false); // zero-decimal currencies must be exact
  });
});

describe("schedules", () => {
  it("monthly on the 31st lands on the last day of short months", () => {
    const o = occurrences({ frequency: "monthly", dayOfMonth: 31 }, "2026-01-01", "2026-04-30").map(
      (x) => x.dueOn,
    );
    expect(o).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    const last = occurrences({ frequency: "monthly", dayOfMonth: -1 }, "2028-02-01", "2028-02-29").map(
      (x) => x.dueOn,
    );
    expect(last).toEqual(["2028-02-29"]);
  });

  it("weekly, biweekly and semimonthly", () => {
    const weekly = occurrences({ frequency: "weekly", weekday: 1 }, "2026-06-01", "2026-06-22").map(
      (x) => x.dueOn,
    );
    expect(weekly).toEqual(["2026-06-01", "2026-06-08", "2026-06-15", "2026-06-22"]);
    const bi = occurrences(
      { frequency: "biweekly", anchorDate: "2026-05-29" },
      "2026-06-01",
      "2026-07-15",
    ).map((x) => x.dueOn);
    expect(bi).toEqual(["2026-06-12", "2026-06-26", "2026-07-10"]);
    const semi = occurrences(
      { frequency: "semimonthly", dayOfMonth: 1, secondDayOfMonth: 15 },
      "2026-06-01",
      "2026-07-01",
    ).map((x) => x.dueOn);
    expect(semi).toEqual(["2026-06-01", "2026-06-15", "2026-07-01"]);
  });

  it("quarterly follows the anchor month; annual uses its month", () => {
    const q = occurrences(
      { frequency: "quarterly", dayOfMonth: 10, anchorDate: "2026-02-10" },
      "2026-01-01",
      "2026-12-31",
    ).map((x) => x.dueOn);
    expect(q).toEqual(["2026-02-10", "2026-05-10", "2026-08-10", "2026-11-10"]);
    const a = occurrences(
      { frequency: "annual", dayOfMonth: 15, monthOfYear: 3 },
      "2026-01-01",
      "2028-12-31",
    ).map((x) => x.dueOn);
    expect(a).toEqual(["2026-03-15", "2027-03-15", "2028-03-15"]);
    const every3 = occurrences(
      { frequency: "interval", every: 3, unit: "monthly", anchorDate: "2026-01-20" },
      "2026-01-01",
      "2026-12-31",
    ).map((x) => x.dueOn);
    expect(every3).toEqual(["2026-01-20", "2026-04-20", "2026-07-20", "2026-10-20"]);
  });

  it("moves a weekend due date to the Friday before or Monday after, keeping the original", () => {
    expect(adjustForWeekend("2026-06-13", "before")).toBe("2026-06-12"); // Saturday
    expect(adjustForWeekend("2026-06-14", "after")).toBe("2026-06-15"); // Sunday
    expect(adjustForWeekend("2026-06-12", "after")).toBe("2026-06-12"); // Friday
    const o = occurrences(
      { frequency: "monthly", dayOfMonth: 14, weekendAdjust: "after" },
      "2026-06-01",
      "2026-06-30",
    );
    expect(o).toEqual([{ originalDueOn: "2026-06-14", dueOn: "2026-06-15" }]);
    expect(nextAfter({ frequency: "monthly", dayOfMonth: 5 }, "2026-06-05")?.dueOn).toBe("2026-07-05");
  });

  it("refuses a half-filled schedule instead of returning nothing", () => {
    expect(() => occurrences({ frequency: "weekly" }, "2026-01-01", "2026-02-01")).toThrow(RangeError);
    expect(() => occurrences({ frequency: "quarterly", dayOfMonth: 1 }, "2026-01-01", "2026-12-31")).toThrow(
      RangeError,
    );
  });

  it("prices a subscription per month", () => {
    expect(monthlyEquivalentMinor(120_000n, { frequency: "annual" })).toBe(10_000n);
    expect(monthlyEquivalentMinor(30_000n, { frequency: "quarterly" })).toBe(10_000n);
    expect(monthlyEquivalentMinor(10_000n, { frequency: "weekly" })).toBe(43_333n);
  });
});

describe("matching a transaction to a due date", () => {
  const target = {
    dueOn: "2026-06-05",
    expectedMinor: 49_900n,
    toleranceBp: 750,
    direction: "out" as const,
    accountId: "acc1",
    merchantId: null,
    payee: "Netflix",
    daysEarly: 2,
    daysLate: 7,
  };
  const tx = (over: Partial<Parameters<typeof matchScore>[1]> = {}) => ({
    id: "t",
    date: "2026-06-06",
    amountMinor: -49_900n,
    accountId: "acc1",
    merchantId: null,
    payee: "UPI-NETFLIX.COM-REF123",
    ...over,
  });

  it("scores a clear match high enough to confirm on its own", () => {
    const m = matchScore(target, tx());
    expect(m?.score).toBeGreaterThanOrEqual(AUTO_CONFIRM_SCORE);
    expect(m?.signals.payeeMatch).toBe(true);
  });

  it("rejects wrong direction, account, window and amount", () => {
    expect(matchScore(target, tx({ amountMinor: 49_900n }))).toBeNull();
    expect(matchScore(target, tx({ accountId: "other" }))).toBeNull();
    expect(matchScore(target, tx({ date: "2026-06-20" }))).toBeNull();
    expect(matchScore(target, tx({ date: "2026-06-01" }))).toBeNull();
    expect(matchScore(target, tx({ amountMinor: -60_000n }))).toBeNull();
  });

  it("does not auto-confirm when only date and amount agree", () => {
    const m = matchScore(target, tx({ payee: "ATM CASH WITHDRAWAL" }));
    expect(m).not.toBeNull();
    expect(m?.score).toBeLessThan(AUTO_CONFIRM_SCORE);
  });

  it("recognises the same payee through bank noise", () => {
    expect(payeesAlike("NETFLIX", "UPI-NETFLIX.COM-REF123")).toBe(true);
    expect(payeesAlike("Airtel Postpaid", "AIRTEL PAYMENT")).toBe(true);
    expect(payeesAlike("Netflix", "Spotify")).toBe(false);
  });
});

describe("spotting recurring payments", () => {
  const mk = (id: string, date: string, amount: number, payee: string, account = "a1"): HistoryTx => ({
    id,
    date,
    amountMinor: BigInt(Math.round(amount * 100)),
    accountId: account,
    currency: "INR",
    merchantId: null,
    payee,
  });

  it("finds a monthly subscription and a weekly one, and ignores ordinary shopping", () => {
    const h: HistoryTx[] = [
      mk("1", "2026-01-05", -499, "NETFLIX"),
      mk("2", "2026-02-05", -499, "NETFLIX"),
      mk("3", "2026-03-05", -499, "NETFLIX"),
      mk("4", "2026-04-06", -499, "NETFLIX"),
      mk("5", "2026-04-01", -300, "MILK MAN"),
      mk("6", "2026-04-08", -300, "MILK MAN"),
      mk("7", "2026-04-15", -300, "MILK MAN"),
      mk("8", "2026-04-02", -250, "RANDOM SHOP"),
      mk("9", "2026-04-09", -90, "RANDOM SHOP"),
      mk("10", "2026-05-20", -1200, "RANDOM SHOP"),
    ];
    const found = detectRecurring(h);
    const names = found.map((f) => `${f.name}:${f.frequency}`);
    expect(names).toContain("NETFLIX:monthly");
    expect(names).toContain("MILK MAN:weekly");
    expect(names.some((n) => n.startsWith("RANDOM SHOP"))).toBe(false);
    const nf = found.find((f) => f.name === "NETFLIX");
    expect(nf?.amountMinor).toBe(49_900n);
    expect(nf?.amountStrategy).toBe("fixed");
    expect(nf?.dayOfMonth).toBe(5);
  });

  it("calls a varying bill 'average' and needs only two for an annual charge", () => {
    const bills = [
      mk("1", "2026-01-10", -1450, "BESCOM ELECTRICITY"),
      mk("2", "2026-02-10", -1500, "BESCOM ELECTRICITY"),
      mk("3", "2026-03-10", -1380, "BESCOM ELECTRICITY"),
      mk("4", "2026-04-10", -1520, "BESCOM ELECTRICITY"),
    ];
    const f = detectRecurring(bills, 1500);
    expect(f[0]?.amountStrategy).toBe("average");
    const yearly = detectRecurring([
      mk("a", "2024-03-15", -11800, "INSURANCE PREMIUM"),
      mk("b", "2025-03-15", -11800, "INSURANCE PREMIUM"),
    ]);
    expect(yearly[0]?.frequency).toBe("annual");
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
  });
});

describe("two goals on one account with no earmark", () => {
  it("share what is left instead of each claiming all of it", () => {
    const half = backingShare({
      baseMinor: 100_000n,
      mineMinor: null,
      othersFixedMinor: 0n,
      unallocatedPeers: 1,
    });
    expect(half).toBe(50_000n);
    // an earmark of 30,000 on a third goal leaves 70,000 to share between the other two
    const rest = backingShare({
      baseMinor: 100_000n,
      mineMinor: null,
      othersFixedMinor: 30_000n,
      unallocatedPeers: 1,
    });
    expect(rest).toBe(35_000n);
    // alone it still gets the whole remainder
    expect(backingShare({ baseMinor: 100_000n, mineMinor: null, othersFixedMinor: 0n })).toBe(100_000n);
  });
});
