import { describe, expect, it } from "vitest";
import { composeData, type DataQuery, parsePeriod, parseDataQuery } from "../src/agent/data-questions.js";
import { extractAmount } from "../src/agent/slots.js";

/**
 * Audit of the amounts Warren reads from a sentence and the sentences it writes back, with no database: the reference is
 * the arithmetic written out by hand from the rule (1 rupee = 100 paise; 1 lakh = 100,000 rupees; a yen has no minor unit;
 * money in is not spending). Periods are checked against the calendar for the household's time zone (Asia/Kolkata, the
 * default, financial year from 1 April). A proven defect is `it.fails` and asserts the CORRECT behaviour.
 */

const minor = (text: string, currency = "INR") => extractAmount(text, currency)?.minor ?? null;

describe("amounts read from a sentence: the cases that work", () => {
  it("plain, Indian-grouped, lakh, thousand and rupee-sign amounts are read exactly", () => {
    expect(minor("spent 250 on petrol")).toBe(25000n);
    expect(minor("20,000")).toBe(2000000n);
    expect(minor("2,00,000")).toBe(20000000n);
    expect(minor("2 lakh")).toBe(20000000n);
    expect(minor("1.5 lakh")).toBe(15000000n);
    expect(minor("2k")).toBe(200000n);
    expect(minor("1.5k dinner")).toBe(150000n);
    expect(minor("₹5000")).toBe(500000n);
    expect(minor("paid rs 450/-")).toBe(45000n);
    expect(minor("five hundred and fifty")).toBe(55000n);
    expect(minor("twenty five thousand")).toBe(2500000n);
  });

  it("a yen amount in digits has no paise (JPY, 0 decimals)", () => {
    expect(minor("5000", "JPY")).toBe(5000n);
  });
});

describe("amounts read from a sentence: a quantity before its unit", () => {
  // F-W8: the first number in the sentence is taken even when a unit word follows it ("2 kg", "2 litre", "3 bottles"):
  // the regex lookahead lets "2" through because the space before "kg" is not a word character. So the quantity is
  // read as the amount of the purchase, and the rupees paid are never read.
  it("F-W8 (fixed): 'bought 2 kg onions for 80' reads the amount as 80, not 2", () => {
    expect(minor("bought 2 kg onions for 80")).toBe(8000n);
  });

  it("F-W8 (fixed): '2 litre milk 60' reads the amount as 60, not 2", () => {
    expect(minor("2 litre milk 60")).toBe(6000n);
  });
});

describe("spelled-out amounts in a currency with no paise", () => {
  // F-W9: the words path multiplies by 100 whatever the currency (`BigInt(best.n) * 100n`), so a spelled yen amount is
  // 100 times too large while the digit path ("5000", above) is right. The household's own currency is passed in.
  it("F-W9 (fixed): 'five thousand' in yen is 5000 yen, not 500000", () => {
    expect(minor("five thousand", "JPY")).toBe(5000n);
  });
});

describe("the one-line answer for a question about spending", () => {
  const cats = [
    { id: "11111111-1111-1111-1111-111111111111", name: "Groceries" },
    { id: "22222222-2222-2222-2222-222222222222", name: "Salary" },
  ];
  const today = "2026-11-02";

  it("'how much did I spend this month' is read as a total of money out this month", () => {
    const q = parseDataQuery("how much did I spend this month?", today, cats, []);
    expect(q?.metric).toBe("total");
    expect(q?.direction).toBe("out");
    expect(q?.period?.from).toBe("2026-11-01");
    expect(q?.period?.to).toBe("2026-11-02");
  });

  it("a total in rupees reads back in rupees with the lakh grouping", () => {
    const q: DataQuery = {
      metric: "total",
      direction: "out",
      terms: [],
      categoryIds: [],
      period: { from: "2026-11-01", to: "2026-11-02", label: "this month" },
      defaulted: false,
      n: 1,
    };
    const seen = [{ outMinor: "150000000", inMinor: "0", count: 1, outCount: 1, inCount: 0, groups: [], biggest: [], smallest: [], latest: [], earliest: null, firstOn: null, lastOn: null, inMinorSum: "0" }];
    expect(composeData(q, seen, "INR", today)).toBe("This month you spent ₹15,00,000.00 across 1 transaction.");
  });

  // F-W10: the 'top categories' answer for a question whose direction is 'any' (for example "which category has the most
  // transactions") lists money IN (a salary) as a category of spending and gives it 2000% of the money out. The headline
  // says "spending of ₹5,000" and the lines mix the two. The answer must not put money in against spending.
  it("F-W10 (fixed): a 'which category' answer shows spending only, and no share above 100% (the query counts money out; see data-questions.test.ts for the whole path)", () => {
    const q: DataQuery = {
      metric: "top",
      direction: "any",
      terms: [],
      categoryIds: [],
      period: { from: "2026-11-01", to: "2026-11-02", label: "this month" },
      defaulted: false,
      groupBy: "category",
      n: 5,
    };
    const seen = [
      {
        count: 4,
        outCount: 3,
        inCount: 1,
        outMinor: "500000",
        inMinor: "10000000",
        firstOn: "2026-11-01",
        lastOn: "2026-11-02",
        biggest: [],
        smallest: [],
        latest: [],
        earliest: null,
        groups: [
          { key: "b", name: "Groceries", totalMinor: "500000", count: 3 },
          { key: "c", name: "Rent", totalMinor: "250000", count: 1 },
        ],
      },
    ];
    const reply = composeData(q, seen, "INR", today);
    // every share is a share of spending: none above 100%
    const shares = [...reply.matchAll(/\((\d+)%/g)].map((m) => Number(m[1]));
    expect(shares.length).toBeGreaterThan(0);
    expect(Math.max(...shares)).toBeLessThanOrEqual(100);
    expect(reply).toContain("Groceries");
  });

  // F-W11: composeData prints every amount as rupees-with-paise: Number(minor) / 100 with two decimals, whatever the
  // currency. A household in yen is told it spent "¥50" for 5,000 yen.
  it("F-W11 (fixed): a yen total reads back as yen (5,000), not as 50", () => {
    const q: DataQuery = {
      metric: "total",
      direction: "out",
      terms: [],
      categoryIds: [],
      period: { from: "2026-11-01", to: "2026-11-02", label: "this month" },
      defaulted: false,
      n: 1,
    };
    const seen = [{ outMinor: "5000", inMinor: "0", count: 3, outCount: 3, inCount: 0, groups: [], biggest: [], smallest: [], latest: [], earliest: null, firstOn: null, lastOn: null }];
    expect(composeData(q, seen, "JPY", today)).toContain("5,000");
  });
});

describe("an average over a period shorter than a month", () => {
  // F-W14: the 'about X a month' figure divides by the number of months in the period, rounded, and never below one. A
  // fortnight is one month for that purpose, so the fortnight's total is said to be a month's spending (about 1/2.2 of the
  // monthly figure the household would actually see). The month figure must be prorated or not said at all.
  it("F-W14 (fixed): an average over the last two weeks does not call the fortnight's total 'a month'", () => {
    const cats = [{ id: "11111111-1111-1111-1111-111111111111", name: "Groceries" }];
    const q = parseDataQuery("what is my average spend in the last 2 weeks", "2026-11-02", cats, []);
    expect(q?.metric).toBe("average");
    const seen = [{ outMinor: "1000000", inMinor: "0", count: 8, outCount: 8, inCount: 0, groups: [], biggest: [], smallest: [], latest: [], earliest: null, firstOn: null, lastOn: null }];
    const reply = composeData(q as DataQuery, seen, "INR", "2026-11-02");
    expect(reply).not.toContain("about ₹10,000.00 a month");
  });
});

describe("how much is in the accounts", () => {
  const balance: DataQuery = { metric: "balance", direction: "any", terms: [], categoryIds: [], period: null, defaulted: false, n: 1 };
  const acct = (name: string, kind: string, balanceMinor: string, excludeFromReports = false) => ({
    id: name,
    name,
    kind,
    currency: "INR",
    balanceMinor,
    archived: false,
    excludeFromReports,
  });

  it("two accounts that are both counted add up", () => {
    const seen = [{ accounts: [acct("HDFC Savings", "bank", "10000000"), acct("Cash", "cash", "50000")] }];
    expect(composeData(balance, seen, "INR", "2026-11-02")).toContain("Across 2 accounts you have ₹1,00,500.00:");
  });

  // F-W12: the product says an account can be "left out of net worth and reports (an account you only keep an eye on)"
  // (apps/web Accounts.tsx). Net worth and the Home "spendable now" both leave it out; Warren's all-accounts total does not.
  it("F-W12 (fixed): the all-accounts total leaves out an account the owner left out of net worth and reports", () => {
    const seen = [{ accounts: [acct("HDFC Savings", "bank", "10000000"), acct("Joint watch", "bank", "5000000", true)] }];
    const reply = composeData(balance, seen, "INR", "2026-11-02");
    expect(reply).not.toContain("1,50,000");
  });

  // F-W13 (S3 wording): a total that nets a loan or a card balance against cash is stated as "you have", and it can come
  // out negative ("you have -₹49,00,000.00"). The owner has money in the bank, not a negative amount of it.
  it("F-W13 (fixed): a negative all-accounts total is not presented as money the household has", () => {
    const seen = [{ accounts: [acct("HDFC Savings", "bank", "10000000"), acct("Home Loan", "loan", "-500000000")] }];
    const reply = composeData(balance, seen, "INR", "2026-11-02");
    expect(reply).not.toMatch(/you have -/);
  });
});

describe("periods: the calendar in the household's time zone", () => {
  // a day on which UTC and India disagree is the first of a month in India; the period follows the day passed in
  it("this month, last month and last quarter from the first day of the month", () => {
    expect(parsePeriod("how much this month", "2026-11-01")).toEqual({ from: "2026-11-01", to: "2026-11-01", label: "this month" });
    expect(parsePeriod("how much last month", "2026-11-01")).toEqual({ from: "2026-10-01", to: "2026-10-31", label: "last month" });
    expect(parsePeriod("how much last quarter", "2026-02-10")).toEqual({ from: "2025-10-01", to: "2025-12-31", label: "last quarter" });
  });

  it("the financial year turns on 1 April, not 1 January", () => {
    expect(parsePeriod("this financial year", "2026-03-31")?.from).toBe("2025-04-01");
    expect(parsePeriod("this financial year", "2026-04-01")?.from).toBe("2026-04-01");
    expect(parsePeriod("last financial year", "2026-04-01")).toEqual({
      from: "2025-04-01",
      to: "2026-03-31",
      label: "last financial year (April 2025 to March 2026)",
    });
  });

  it("a month named without a year is the last time it came, never a month still to come", () => {
    expect(parsePeriod("spent in march", "2026-02-10")).toEqual({ from: "2025-03-01", to: "2025-03-31", label: "March 2025" });
    expect(parsePeriod("spent in november", "2026-11-02")).toEqual({ from: "2026-11-01", to: "2026-11-02", label: "November 2026" });
  });

  it("this week starts on Monday; last week is the whole of the Monday to Sunday before", () => {
    expect(parsePeriod("this week", "2026-11-08")?.from).toBe("2026-11-02");
    expect(parsePeriod("last week", "2026-11-08")).toEqual({ from: "2026-10-26", to: "2026-11-01", label: "last week" });
  });

  it("a day said by name", () => {
    expect(parsePeriod("yesterday", "2026-11-01")).toEqual({ from: "2026-10-31", to: "2026-10-31", label: "yesterday" });
    expect(parsePeriod("on 5 october", "2026-11-02")).toEqual({ from: "2026-10-05", to: "2026-10-05", label: "05/10/2026" });
  });
});
