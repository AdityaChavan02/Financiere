import { describe, expect, it } from "vitest";
import {
  add,
  addDays,
  allocateEvenly,
  budgetStatus,
  categorize,
  compileSafeRegex,
  detectHeaderRow,
  endOfMonth,
  formatMoney,
  isCompleteMapping,
  isIsoDate,
  lastMonths,
  MoneyError,
  money,
  monthlyFlow,
  mulRatio,
  netWorth,
  normalizeRows,
  parseDate,
  parseMinor,
  type Rule,
  rowKeys,
  spendingByCategory,
  subtract,
  suggestMapping,
  suggestRules,
  sum,
  toDecimalString,
  verifyRunningBalance,
} from "../src/index.js";

describe("money: parsing", () => {
  it.each([
    ["1234", 123400n],
    ["1,234.56", 123456n],
    ["1,23,456.78", 12345678n],
    ["₹ 1,000", 100000n],
    ["Rs. 500", 50000n],
    ["-250.5", -25050n],
    ["(250.50)", -25050n],
    ["250.50 Dr", -25050n],
    ["250.50 Cr", 25050n],
    ["0.07", 7n],
    [".5", 50n],
    ["10.500", 1050n],
  ])("parses %s", (text, expected) => {
    expect(parseMinor(text, "INR")).toBe(expected);
  });

  it.each(["", "abc", "1.2.3", "1,,2", "12.345", "1e5", "--5", "NaN", "9".repeat(30)])(
    "refuses %s",
    (text) => {
      expect(parseMinor(text, "INR")).toBeNull();
    },
  );

  it("reads european convention", () => {
    expect(parseMinor("1.234,56", "EUR", { convention: "eu" })).toBe(123456n);
  });

  it("respects zero-decimal currencies", () => {
    expect(parseMinor("1500", "JPY")).toBe(1500n);
    expect(parseMinor("15.5", "JPY")).toBeNull();
  });
});

describe("money: arithmetic and formatting", () => {
  it("adds and subtracts exactly (no float drift)", () => {
    let total = money(0n);
    for (let i = 0; i < 1000; i++) total = add(total, money(10n)); // 1000 x 0.10
    expect(total.minor).toBe(10000n);
    expect(subtract(money(100n), money(30n)).minor).toBe(70n);
  });

  it("refuses to mix currencies", () => {
    expect(() => add(money(1n, "INR"), money(1n, "USD"))).toThrow(MoneyError);
    expect(() => sum([money(1n, "USD")], "INR")).toThrow(MoneyError);
  });

  it("allocates remainders without losing a paisa", () => {
    const parts = allocateEvenly(money(10000n), 3);
    expect(parts.map((p) => p.minor)).toEqual([3334n, 3333n, 3333n]);
    expect(sum(parts).minor).toBe(10000n);
    expect(sum(allocateEvenly(money(-1n), 3)).minor).toBe(-1n);
  });

  it("applies percentages with half-up rounding", () => {
    expect(mulRatio(money(10050n), 18n, 100n).minor).toBe(1809n); // 18% of 100.50 = 18.09
    expect(mulRatio(money(-5n), 1n, 2n).minor).toBe(-3n); // -2.5 -> -3 (away from zero)
  });

  it("formats with Indian grouping and a true minus", () => {
    expect(formatMoney(money(12345678n))).toBe("₹1,23,456.78");
    expect(formatMoney(money(-50n))).toBe("−₹0.50");
    expect(toDecimalString(money(-123456n))).toBe("-1234.56");
    expect(toDecimalString(money(5n, "JPY"))).toBe("5");
  });

  it("formats beyond double precision exactly", () => {
    expect(formatMoney(money(900719925474099100n))).toContain("9,00,71,99,25,47,40,991.00");
  });
});

describe("dates", () => {
  it.each([
    ["2026-04-03", "2026-04-03"],
    ["03/04/2026", "2026-04-03"],
    ["03-04-26", "2026-04-03"],
    ["3 Apr 2026", "2026-04-03"],
    ["03-Apr-26", "2026-04-03"],
    ["Apr 3, 2026", "2026-04-03"],
    ["20260403", "2026-04-03"],
    ["03/04/2026 14:22:10", "2026-04-03"],
  ])("parses %s", (text, expected) => {
    expect(parseDate(text)).toBe(expected);
  });

  it("honours month-first order only when asked", () => {
    expect(parseDate("04/03/2026")).toBe("2026-03-04");
    expect(parseDate("04/03/2026", { order: "mdy" })).toBe("2026-04-03");
  });

  it("rejects impossible dates", () => {
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("hello")).toBeNull();
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2025-02-29")).toBe(false);
  });

  it("does arithmetic without time zones", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(endOfMonth("2024-02-10")).toBe("2024-02-29");
    expect(lastMonths("2026-02-15", 4)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
});

describe("rules", () => {
  const rules: Rule[] = [
    {
      id: "b",
      priority: 20,
      active: true,
      field: "payee",
      op: "contains",
      value: "amazon",
      categoryId: "shopping",
    },
    {
      id: "a",
      priority: 10,
      active: true,
      field: "payee",
      op: "contains",
      value: "amazon prime",
      categoryId: "subs",
    },
    {
      id: "c",
      priority: 30,
      active: false,
      field: "payee",
      op: "contains",
      value: "uber",
      categoryId: "travel",
    },
    { id: "d", priority: 40, active: true, field: "amount", op: "gt", value: "5000000", categoryId: "big" },
  ];
  it("uses priority, then falls through", () => {
    expect(
      categorize(rules, { payee: "AMAZON PRIME MEMBERSHIP", memo: "", amountMinor: -1n })?.categoryId,
    ).toBe("subs");
    expect(categorize(rules, { payee: "Amazon.in", memo: "", amountMinor: -1n })?.categoryId).toBe(
      "shopping",
    );
  });
  it("ignores inactive rules and non-matches", () => {
    expect(categorize(rules, { payee: "Uber trip", memo: "", amountMinor: -100n })).toBeNull();
  });
  it("matches amount thresholds on absolute value", () => {
    expect(categorize(rules, { payee: "x", memo: "", amountMinor: -6000000n })?.ruleId).toBe("d");
  });
  it("rejects catastrophic regexes", () => {
    expect(compileSafeRegex("(a+)+$")).toBeNull();
    expect(compileSafeRegex("swig+y")).not.toBeNull();
  });
  it("suggests a rule after repeated corrections", () => {
    const s = suggestRules(
      [
        { payee: "Blue Tokai Coffee", categoryId: "food" },
        { payee: "BLUE TOKAI COFFEE", categoryId: "food" },
        { payee: "One-off", categoryId: "x" },
      ],
      [],
    );
    expect(s).toEqual([{ value: "blue tokai coffee", categoryId: "food", count: 2 }]);
  });
});

describe("import mapping", () => {
  const table = [
    ["HDFC BANK Ltd.", "", "", "", "", "", ""],
    ["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"],
    ["01/04/26", "UPI-SWIGGY-12345", "0000123", "01/04/26", "450.00", "", "10,550.00"],
    ["02/04/26", "SALARY APR", "0000999", "02/04/26", "", "50,000.00", "60,550.00"],
    ["02/04/26", "UPI-SWIGGY-12345", "0000124", "02/04/26", "450.00", "", "60,100.00"],
    ["", "", "", "", "", "", ""],
    ["", "Closing balance", "", "", "", "", "60,100.00"],
  ];

  it("finds the header and a complete mapping", () => {
    const h = detectHeaderRow(table);
    expect(h).toBe(1);
    const m = suggestMapping(table[h] ?? []);
    expect(isCompleteMapping(m)).toBe(true);
    expect(m).toMatchObject({ date: 0, description: 1, debit: 4, credit: 5, balance: 6 });
  });

  it("normalises rows, skips footers, and reconciles the running balance", () => {
    const m = suggestMapping(table[1] ?? []);
    if (!isCompleteMapping(m)) throw new Error("mapping");
    const r = normalizeRows(table, 1, m, "INR");
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => x.amountMinor)).toEqual([-45000n, 5000000n, -45000n]);
    expect(r.skipped).toBe(2);
    expect(verifyRunningBalance(r.rows)).toEqual({ ok: true, firstBreakIndex: null, checked: 2 });
  });

  it("gives identical rows distinct but stable keys", () => {
    const m = suggestMapping(table[1] ?? []);
    if (!isCompleteMapping(m)) throw new Error("mapping");
    const { rows } = normalizeRows(table, 1, m, "INR");
    const dup = [rows[0], rows[0]] as typeof rows;
    const k = rowKeys(dup);
    expect(k[0]).not.toBe(k[1]);
    expect(rowKeys(dup)).toEqual(k);
  });

  it("detects a broken running balance", () => {
    const m = suggestMapping(table[1] ?? []);
    if (!isCompleteMapping(m)) throw new Error("mapping");
    const { rows } = normalizeRows(table, 1, m, "INR");
    const tampered = rows.map((r, i) => (i === 1 ? { ...r, amountMinor: r.amountMinor + 1n } : r));
    expect(verifyRunningBalance(tampered).ok).toBe(false);
  });

  it("reports unreadable rows instead of dropping them", () => {
    const bad = [table[1] as string[], ["01/04/26", "X", "", "", "ten rupees", "", ""]];
    const m = suggestMapping(bad[0] ?? []);
    if (!isCompleteMapping(m)) throw new Error("mapping");
    const r = normalizeRows(bad, 0, m, "INR");
    expect(r.rows).toHaveLength(0);
    expect(r.errors[0]?.reason).toContain("Unreadable amount");
  });

  it("handles a single signed amount column", () => {
    const t = [
      ["Date", "Description", "Amount"],
      ["2026-04-01", "Coffee", "-120.00"],
      ["2026-04-02", "Refund", "30"],
    ];
    const m = suggestMapping(t[0] ?? []);
    if (!isCompleteMapping(m)) throw new Error("mapping");
    expect(normalizeRows(t, 0, m, "INR").rows.map((r) => r.amountMinor)).toEqual([-12000n, 3000n]);
  });
});

describe("reports", () => {
  const facts = [
    { date: "2026-03-05", amountMinor: 100000n, categoryId: "salary", isTransfer: false },
    { date: "2026-03-06", amountMinor: -30000n, categoryId: "food", isTransfer: false },
    { date: "2026-03-07", amountMinor: -50000n, categoryId: null, isTransfer: false },
    { date: "2026-03-08", amountMinor: -999n, categoryId: null, isTransfer: true },
    { date: "2026-04-01", amountMinor: -10000n, categoryId: "food", isTransfer: false },
  ];
  it("computes monthly flow ignoring transfers", () => {
    const f = monthlyFlow(facts, ["2026-02", "2026-03", "2026-04"]);
    expect(f[0]?.netMinor).toBe(0n);
    expect(f[1]).toMatchObject({ incomeMinor: 100000n, expenseMinor: 80000n, netMinor: 20000n });
    expect(f[2]?.expenseMinor).toBe(10000n);
  });
  it("totals spending by category largest first", () => {
    const s = spendingByCategory(facts);
    expect(s[0]).toMatchObject({ categoryId: null, totalMinor: 50000n });
    expect(s[1]).toMatchObject({ categoryId: "food", totalMinor: 40000n, count: 2 });
  });
  it("flags budgets", () => {
    const b = budgetStatus(
      [
        { categoryId: "food", amountMinor: 45000n },
        { categoryId: "fun", amountMinor: 100n },
      ],
      spendingByCategory(facts),
    );
    expect(b[0]?.status).toBe("warning");
    expect(b[1]).toMatchObject({ status: "ok", spentMinor: 0n });
    expect(
      budgetStatus([{ categoryId: "food", amountMinor: 30000n }], spendingByCategory(facts))[0]?.status,
    ).toBe("over");
  });
  it("separates assets and liabilities", () => {
    expect(
      netWorth([
        { balanceMinor: 100000n, isLiability: false },
        { balanceMinor: -40000n, isLiability: true },
        { balanceMinor: -1000n, isLiability: false },
      ]),
    ).toEqual({ assetsMinor: 100000n, liabilitiesMinor: 41000n, netMinor: 59000n });
  });
  it("counts a credit card in credit as money owed to you, not as debt", () => {
    expect(
      netWorth([
        { balanceMinor: 100000n, isLiability: false },
        { balanceMinor: 4500n, isLiability: true },
      ]),
    ).toEqual({ assetsMinor: 104500n, liabilitiesMinor: 0n, netMinor: 104500n });
  });
});

import { computeInvoice, GST_RATES_BP, parseQuantityMilli } from "../src/index.js";

describe("invoice maths", () => {
  it("rounds per line and totals as the exact sum of lines", () => {
    const r = computeInvoice(
      [
        { description: "A", quantityMilli: 3000n, unitPriceMinor: 3333n, taxRateBp: 1800 }, // 99.99 -> tax 18.00 (17.9982)
        { description: "B", quantityMilli: 1500n, unitPriceMinor: 10000n, taxRateBp: 500 }, // 150.00 -> tax 7.50
      ],
      false,
    );
    expect(r.lines[0]?.amountMinor).toBe(9999n);
    expect(r.lines[0]?.taxMinor).toBe(1800n);
    expect(r.lines[1]?.amountMinor).toBe(15000n);
    expect(r.subtotalMinor).toBe(24999n);
    expect(r.taxMinor).toBe(2550n);
    expect(r.totalMinor).toBe(27549n);
    expect(r.cgstMinor + r.sgstMinor).toBe(2550n);
    expect(r.igstMinor).toBe(0n);
  });

  it("uses integrated tax for interstate supply and splits odd paise without losing one", () => {
    const inter = computeInvoice(
      [{ description: "A", quantityMilli: 1000n, unitPriceMinor: 101n, taxRateBp: 1800 }],
      true,
    );
    expect(inter.igstMinor).toBe(inter.taxMinor);
    const intra = computeInvoice(
      [{ description: "A", quantityMilli: 1000n, unitPriceMinor: 5n, taxRateBp: 1800 }],
      false,
    );
    expect(intra.cgstMinor + intra.sgstMinor).toBe(intra.taxMinor);
  });

  it("groups tax by rate and validates input", () => {
    const r = computeInvoice(
      [
        { description: "A", quantityMilli: 1000n, unitPriceMinor: 10000n, taxRateBp: 1800 },
        { description: "B", quantityMilli: 2000n, unitPriceMinor: 5000n, taxRateBp: 1800 },
        { description: "C", quantityMilli: 1000n, unitPriceMinor: 1000n, taxRateBp: 0 },
      ],
      false,
    );
    expect(r.byRate).toEqual([
      { rateBp: 0, taxableMinor: 1000n, taxMinor: 0n },
      { rateBp: 1800, taxableMinor: 20000n, taxMinor: 3600n },
    ]);
    expect(() =>
      computeInvoice([{ description: "x", quantityMilli: 0n, unitPriceMinor: 1n, taxRateBp: 0 }], false),
    ).toThrow(RangeError);
    expect(() =>
      computeInvoice([{ description: "x", quantityMilli: 1n, unitPriceMinor: 1n, taxRateBp: 20000 }], false),
    ).toThrow(RangeError);
    expect(GST_RATES_BP).toContain(1800);
  });

  it("parses quantities", () => {
    expect(parseQuantityMilli("2")).toBe(2000n);
    expect(parseQuantityMilli("1.5")).toBe(1500n);
    expect(parseQuantityMilli("0.001")).toBe(1n);
    expect(parseQuantityMilli("0")).toBeNull();
    expect(parseQuantityMilli("1.2345")).toBeNull();
    expect(parseQuantityMilli("-1")).toBeNull();
  });
});

import { gainByTerm, isLongTerm, Ledger } from "../src/index.js";

describe("capital gains, as an accountant would split them", () => {
  it("is long-term only after more than 12 calendar months, whatever the leap years", () => {
    expect(isLongTerm("2024-03-15", "2025-03-15", "stock")).toBe(false);
    expect(isLongTerm("2024-03-15", "2025-03-16", "stock")).toBe(true);
    // 2023-03-01 to 2024-02-29 is 365 days but not more than 12 months
    expect(isLongTerm("2023-03-01", "2024-02-29", "stock")).toBe(false);
    expect(isLongTerm("2024-01-31", "2025-02-01", "stock")).toBe(true);
    expect(isLongTerm("2023-01-10", "2024-06-01", "bond")).toBe(false);
    expect(isLongTerm("2023-01-10", "2025-01-11", "bond")).toBe(true);
  });

  it("gives each lot its own cost: 1 unit at 100 (long), 1 at 200 (short), both sold at 250 -> 150 long, 50 short", () => {
    const S = 10n ** 8n;
    const l = new Ledger("INR");
    l.applyTrade({
      id: "b1",
      securityId: "x",
      date: "2024-01-01",
      qty: 1n * S,
      price: 100n * S,
      feeMinor: 0n,
    });
    l.applyTrade({
      id: "b2",
      securityId: "x",
      date: "2025-06-01",
      qty: 1n * S,
      price: 200n * S,
      feeMinor: 0n,
    });
    l.applyTrade({
      id: "s",
      securityId: "x",
      date: "2025-09-01",
      qty: -2n * S,
      price: 250n * S,
      feeMinor: 0n,
    });
    const sale = l.realized[0];
    expect(sale?.gainFifoMinor).toBe(20000n);
    const g = gainByTerm(sale as NonNullable<typeof sale>, "stock");
    expect(g).toEqual({ longMinor: 15000n, shortMinor: 5000n });
  });
});
