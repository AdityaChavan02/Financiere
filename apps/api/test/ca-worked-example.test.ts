import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * A chartered accountant's worked example. One household, one month, every figure worked out by hand first
 * (in rupees, written beside each assertion), then checked against what the app shows. If a rule changes,
 * the arithmetic in the comments has to change with it.
 *
 *   Accounts       Savings (INR, opening 50,000), Card (credit card), Wise (USD), all opened before this month
 *   Budgets        Groceries 8,000 · Food & dining 3,000 · Utilities & bills 2,000
 *   This month     Salary                    +1,00,000   Savings   Salary
 *                  Big Bazaar                   -5,000   Savings   Groceries
 *                  Barbeque Nation              -2,000   Card      Food & dining > Restaurants
 *                  ATM cash                     -3,000   Savings   (no category)
 *                  Cash from Ravi               +1,000   Savings   (no category)
 *                  Myntra                       -4,000   Card      Shopping (no budget)
 *                  DMart, split                 -6,000   Savings   Groceries 4,000 + Fuel 2,000
 *                  Card payment                -10,000   Savings -> Card (a transfer)
 *                  Barbeque Nation refund         +500   Card      linked to the dinner
 *                  Amazon US                     -$50    Wise      Shopping, at 83.00 = -4,150
 *   Still to pay   Electricity bill 1,500, due later this month, Utilities & bills
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const today = new Date().toLocaleDateString("en-CA");
const month = today.slice(0, 7);
const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
const billDay = Math.min(Number(today.slice(8, 10)) + 1, lastDay);
const billLater = Number(today.slice(8, 10)) < lastDay; // on the last day of a month there is no "later this month"

const ids: Record<string, string> = {};
const rupees = (r: number) => String(Math.round(r * 100));

async function tx(account: string, amount: number, payee: string, category?: string) {
  const r = await c.req("POST", "/api/transactions", {
    accountId: ids[account],
    postedOn: today,
    amountMinor: rupees(amount),
    payee,
    memo: "",
    ...(category ? { categoryId: ids[category] } : {}),
  });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
}

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Worked example",
    name: "CA",
    email: "ca@example.com",
    password: "a chartered accountant",
    currency: "INR",
  });
  const account = async (key: string, body: Record<string, unknown>) => {
    const r = await c.req("POST", "/api/accounts", {
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2025-01-01",
      ...body,
    });
    expect(r.statusCode, r.body).toBe(201);
    ids[key] = c.json<{ account: { id: string } }>(r).account.id;
  };
  await account("savings", { name: "Savings", kind: "bank", openingBalanceMinor: rupees(50_000) });
  await account("card", { name: "Card", kind: "credit_card" });
  await account("wise", { name: "Wise", kind: "bank", currency: "USD" });

  const cats = c.json<{ categories: { id: string; name: string }[] }>(await c.req("GET", "/api/categories"));
  const cat = (name: string) => (cats.categories.find((x) => x.name === name) as { id: string }).id;
  for (const n of [
    "Groceries",
    "Food & dining",
    "Restaurants",
    "Salary",
    "Shopping",
    "Fuel",
    "Utilities & bills",
    "Electricity",
  ])
    ids[n] = cat(n);

  for (const [n, amt] of [
    ["Groceries", 8_000],
    ["Food & dining", 3_000],
    ["Utilities & bills", 2_000],
  ] as const) {
    const r = await c.req("PUT", "/api/budgets", { month, categoryId: ids[n], amountMinor: rupees(amt) });
    expect(r.statusCode, r.body).toBe(200);
  }

  await tx("savings", 100_000, "Salary", "Salary");
  await tx("savings", -5_000, "Big Bazaar", "Groceries");
  const dinner = await tx("card", -2_000, "Barbeque Nation", "Restaurants");
  // these two are meant to have no category (the example counts uncategorised money): the app would categorise them on the way in, so it is taken off again
  for (const id of [await tx("savings", -3_000, "ATM cash"), await tx("savings", 1_000, "Cash from Ravi")])
    await app.pool.query("UPDATE transactions SET category_id = NULL, categorized_by = '' WHERE id = $1", [id]);
  await tx("card", -4_000, "Myntra", "Shopping");
  const dmart = await tx("savings", -6_000, "DMart");
  const split = await c.req("PUT", `/api/transactions/${dmart}/splits`, {
    parts: [
      { amountMinor: rupees(-4_000), categoryId: ids.Groceries },
      { amountMinor: rupees(-2_000), categoryId: ids.Fuel },
    ],
  });
  expect(split.statusCode, split.body).toBe(200);
  const transfer = await c.req("POST", "/api/transactions/transfers", {
    fromAccountId: ids.savings,
    toAccountId: ids.card,
    postedOn: today,
    amountMinor: rupees(10_000),
  });
  expect(transfer.statusCode, transfer.body).toBe(201);
  const refund = await tx("card", 500, "Barbeque Nation refund");
  const link = await c.req("POST", "/api/refunds", { refundTxId: refund, originalTxId: dinner });
  expect([200, 201]).toContain(link.statusCode);

  const rate = await c.req("PUT", "/api/exchange-rates", {
    from: "USD",
    to: "INR",
    date: today,
    rate: "83.00",
  });
  expect(rate.statusCode, rate.body).toBe(200);
  const us = await c.req("POST", "/api/transactions", {
    accountId: ids.wise,
    postedOn: today,
    amountMinor: "-5000", // $50.00
    payee: "Amazon US",
    memo: "",
    categoryId: ids.Shopping,
  });
  expect(us.statusCode, us.body).toBe(201);

  if (billLater) {
    const bill = await c.req("POST", "/api/recurring", {
      name: "Electricity",
      kind: "bill",
      accountId: ids.savings,
      categoryId: ids.Electricity,
      amountMinor: rupees(1_500),
      frequency: "monthly",
      dayOfMonth: billDay,
      startsOn: `${month}-01`,
    });
    expect(bill.statusCode, bill.body).toBe(201);
  }
});
afterAll(async () => close());

interface Overview {
  receivedMinor: string;
  spentMinor: string;
  totalSpentMinor: string;
  outsideBudgetsMinor: string;
  uncategorisedSpentMinor: string;
  savedMinor: string;
  stillToPayMinor: string;
  basis: string;
  envelopeMinor: string;
  leftToSpendMinor: string;
}

describe("the month on the home screen", () => {
  it("received: salary 1,00,000 + uncategorised money in 1,000 = 1,01,000 (the linked refund is not income)", async () => {
    const h = c.json<{ overview: Overview }>(await c.req("GET", "/api/home")).overview;
    expect(h.receivedMinor).toBe(rupees(101_000));
  });

  it("spent: 5,000 + 1,500 (dinner less refund) + 3,000 + 4,000 + 6,000 + 4,150 (US$50 at 83) = 23,650; the card payment is not spending", async () => {
    const h = c.json<{ overview: Overview }>(await c.req("GET", "/api/home")).overview;
    expect(h.totalSpentMinor).toBe(rupees(23_650));
    expect(h.savedMinor).toBe(rupees(101_000 - 23_650));
  });

  it("budgets: Groceries 9,000 of 8,000, Food & dining 1,500 of 3,000, Utilities 0 of 2,000 with 1,500 held for the bill", async () => {
    const b = c.json<{
      lines: { categoryId: string; spentMinor: string; freeMinor: string; status: string }[];
    }>(await c.req("GET", `/api/budgets?month=${month}`));
    const line = (n: string) => b.lines.find((l) => l.categoryId === ids[n]);
    expect(line("Groceries")?.spentMinor).toBe(rupees(9_000));
    expect(line("Groceries")?.status).toBe("over");
    expect(line("Food & dining")?.spentMinor).toBe(rupees(1_500));
    expect(line("Utilities & bills")?.spentMinor).toBe("0");
    expect(line("Utilities & bills")?.freeMinor).toBe(rupees(billLater ? 500 : 2_000));
  });

  it("left to spend: what the budgets leave (-1,000 + 1,500 + 500 = 1,000) less everything spent outside them, 23,650 - 10,500 = 13,150 (of which 3,000 has no category) = -12,150", async () => {
    const h = c.json<{ overview: Overview }>(await c.req("GET", "/api/home")).overview;
    expect(h.basis).toBe("budget");
    expect(h.spentMinor).toBe(rupees(10_500));
    expect(h.uncategorisedSpentMinor).toBe(rupees(3_000));
    expect(h.outsideBudgetsMinor).toBe(rupees(13_150));
    expect(h.leftToSpendMinor).toBe(rupees(billLater ? -12_150 : -10_650));
  });
});

describe("balances and net worth", () => {
  it("Savings 50,000 + 1,00,000 - 5,000 - 3,000 + 1,000 - 6,000 - 10,000 = 1,27,000; Card -2,000 - 4,000 + 10,000 + 500 = 4,500; Wise -$50", async () => {
    const accts = c.json<{ accounts: { id: string; balanceMinor: string }[] }>(
      await c.req("GET", "/api/accounts"),
    );
    const bal = (k: string) => accts.accounts.find((x) => x.id === ids[k])?.balanceMinor;
    expect(bal("savings")).toBe(rupees(127_000));
    expect(bal("card")).toBe(rupees(4_500));
    expect(bal("wise")).toBe("-5000");
  });

  it("net worth in rupees: 1,27,000 + 4,500 - 4,150 = 1,27,350", async () => {
    const d = c.json<{ netWorth: { netMinor?: string; totalMinor?: string } }>(
      await c.req("GET", "/api/reports/dashboard?months=1"),
    );
    const nw = d.netWorth.netMinor ?? d.netWorth.totalMinor;
    expect(nw).toBe(rupees(127_350));
  });
});

describe("the year report agrees with the home screen", () => {
  it("this month's income, spending and what was kept match", async () => {
    const fy = c.json<{
      months: { month: string; incomeMinor: string; expenseMinor: string; keptMinor: string }[];
    }>(await c.req("GET", "/api/reports/fiscal-year"));
    const m = fy.months.find((x) => x.month === month);
    expect(m?.incomeMinor).toBe(rupees(101_000));
    expect(m?.expenseMinor).toBe(rupees(23_650));
    expect(m?.keptMinor).toBe(rupees(77_350));
  });
});
