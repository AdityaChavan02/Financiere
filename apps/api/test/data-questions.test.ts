import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseDataQuery, parsePeriod, periodBefore } from "../src/agent/data-questions.js";
import { Client, freshApp } from "./helpers.js";

/**
 * Questions about the household's own records are answered from them. A small household is built (two accounts, a month of
 * payments last month and some this month) and real questions are asked of Warren; every answer is checked against the figures.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;

const today = new Date().toLocaleDateString("en-CA");
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const firstOfThis = `${today.slice(0, 7)}-01`;
const lastMonthEnd = addDays(firstOfThis, -1);
const L = (day: number) => `${lastMonthEnd.slice(0, 7)}-${String(day).padStart(2, "0")}`;
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

let hdfc = "";
let cash = "";

const category = async (name: string, kind = "expense") => {
  const list = c.json<{ categories: { id: string; name: string }[] }>(await c.req("GET", "/api/categories")).categories;
  const have = list.find((x) => x.name === name);
  if (have) return have.id;
  return c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind, parentId: null })).id;
};
const tx = async (account: string, postedOn: string, rupees: number, payee: string, categoryId?: string) => {
  const r = await c.req("POST", "/api/transactions", {
    accountId: account,
    postedOn,
    amountMinor: String(Math.round(rupees * 100)),
    payee,
    ...(categoryId ? { categoryId } : {}),
  });
  expect(r.statusCode, r.body).toBe(201);
};
const ask = async (message: string) =>
  c.json<{ reply: string; proposals: unknown[]; actions: { action: string }[] }>(await c.req("POST", "/api/agent/messages", { message }));

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  expect((await c.req("POST", "/api/auth/register", { householdName: "Ask", name: "Owner", email: "ask@example.com", password: "a long ask password", currency: "INR" })).statusCode).toBe(201);
  hdfc = c.json<{ account: { id: string } }>(await c.req("POST", "/api/accounts", { name: "HDFC Savings", kind: "bank", currency: "INR", openingBalanceMinor: "50000000", openingDate: "2025-01-01" })).account.id;
  cash = c.json<{ account: { id: string } }>(await c.req("POST", "/api/accounts", { name: "Cash", kind: "cash", currency: "INR", openingBalanceMinor: "500000", openingDate: "2025-01-01" })).account.id;
  const [dining, groceries, utilities, transport, shopping, rent, fun, salary] = await Promise.all(
    ["Dining out", "Groceries", "Electricity", "Taxis", "Shopping", "Rent", "Streaming", "Salary"].map((n) => category(n, n === "Salary" ? "income" : "expense")),
  );
  // last month
  await tx(hdfc, L(1), 100000, "ACME PAYROLL", salary);
  await tx(hdfc, L(5), -450, "Swiggy", dining);
  await tx(hdfc, L(6), -600, "Zomato", dining);
  await tx(hdfc, L(10), -3200, "Big Bazaar", groceries);
  await tx(hdfc, L(12), -1800, "Tata Power electricity bill", utilities);
  await tx(hdfc, L(15), -250, "Uber", transport);
  await tx(cash, L(20), -2500, "Amazon", shopping);
  await tx(hdfc, L(25), -25000, "House rent", rent);
  // this month (all today, so the figures do not depend on the day of the month)
  await tx(hdfc, today, -500, "Swiggy", dining);
  await tx(hdfc, today, -1500, "Big Bazaar", groceries);
  await tx(hdfc, today, -649, "Netflix", fun);
}, 120_000);
afterAll(async () => close());

describe("reading a question into a query", () => {
  const cats = [{ id: "g", name: "Groceries" }, { id: "d", name: "Dining out" }];
  const accts = [{ id: "h", name: "HDFC Savings", kind: "bank" }, { id: "c", name: "Cash", kind: "cash" }];
  const q = (s: string, now = "2026-11-15") => parseDataQuery(s, now, cats, accts);

  it("finds the dates a question talks about", () => {
    expect(parsePeriod("what did I spend yesterday", "2026-11-15")).toMatchObject({ from: "2026-11-14", to: "2026-11-14" });
    expect(parsePeriod("last month", "2026-11-15")).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    expect(parsePeriod("this week", "2026-11-15")).toMatchObject({ from: "2026-11-09", to: "2026-11-15" });
    expect(parsePeriod("last week", "2026-11-15")).toMatchObject({ from: "2026-11-02", to: "2026-11-08" });
    expect(parsePeriod("in october", "2026-11-15")).toMatchObject({ from: "2026-10-01", to: "2026-10-31", label: "October 2026" });
    expect(parsePeriod("in december", "2026-11-15")).toMatchObject({ from: "2025-12-01", to: "2025-12-31" }); // not yet: last year's
    expect(parsePeriod("in the last 10 days", "2026-11-15")).toMatchObject({ from: "2026-11-06", to: "2026-11-15" });
    expect(parsePeriod("on 5 october", "2026-11-15")).toMatchObject({ from: "2026-10-05", to: "2026-10-05" });
    expect(parsePeriod("this financial year", "2026-11-15")).toMatchObject({ from: "2026-04-01", to: "2026-11-15" });
    expect(parsePeriod("last financial year", "2026-11-15")).toMatchObject({ from: "2025-04-01", to: "2026-03-31" });
    expect(parsePeriod("how much is left", "2026-11-15")).toBeNull();
    expect(periodBefore({ from: "2026-11-01", to: "2026-11-15", label: "this month" }, "2026-11-15")).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
  });

  it("takes a payee, a category, an account and a direction out of the sentence", () => {
    expect(q("How much did I spend on Swiggy last week?")).toMatchObject({ metric: "total", direction: "out", terms: ["swiggy"] });
    expect(q("how much did i spend on groceries last month")).toMatchObject({ category: { name: "Groceries" }, terms: [] });
    expect(q("how much did I earn in october")).toMatchObject({ direction: "in", period: { label: "October 2026" } });
    expect(q("what is the balance in my HDFC account")).toMatchObject({ metric: "balance", account: { name: "HDFC Savings" } });
    expect(q("how many times did I order from Zomato this month")).toMatchObject({ metric: "count", terms: ["zomato"] });
    expect(q("what was my biggest expense last month")).toMatchObject({ metric: "biggest", n: 1 });
    expect(q("show me my top 5 biggest expenses")).toMatchObject({ metric: "biggest", n: 5 });
    expect(q("when did I last pay the electricity bill")).toMatchObject({ metric: "last", terms: ["electricity"] });
    expect(q("which category do I spend the most on")).toMatchObject({ metric: "top", groupBy: "category" });
    expect(q("compare this month with last month")).toMatchObject({ metric: "compare" });
  });

  it("leaves alone what is not a question about records", () => {
    expect(q("How much can I spend this month?")).toBeNull(); // what is left, not what was spent
    expect(q("add 450 for coffee")).toBeNull();
    expect(q("I spent 450 on coffee")).toBeNull();
    expect(q("what bills are due this week")).toBeNull();
    expect(q("what is my net worth")).toBeNull();
    expect(q("open my transactions")).toBeNull();
  });
});

describe("Warren answers from the records", () => {
  it("adds up spending on a payee for a period", async () => {
    expect((await ask("How much did I spend on Swiggy last month?")).reply).toContain("₹450.00");
    expect((await ask("how much did i spend on swiggy this month")).reply).toContain("₹500.00");
  });

  it("adds up a category", async () => {
    expect((await ask("How much did I spend on groceries last month?")).reply).toContain("₹3,200.00");
    expect((await ask("what did I spend on groceries this month")).reply).toContain("₹1,500.00");
  });

  it("adds up everything for a period, and income", async () => {
    // 450 + 600 + 3,200 + 1,800 + 250 + 2,500 + 25,000
    expect((await ask("How much did I spend last month?")).reply).toContain("₹33,800.00");
    expect((await ask("how much did I earn last month")).reply).toContain("₹1,00,000.00");
  });

  it("finds the biggest and the top few", async () => {
    const biggest = (await ask("What was my biggest expense last month?")).reply;
    expect(biggest).toContain("₹25,000.00");
    expect(biggest).toContain("House rent");
    const top3 = (await ask("show my top 3 biggest expenses last month")).reply;
    expect(top3).toContain("House rent");
    expect(top3).toContain("Big Bazaar");
    expect(top3).toContain("Amazon");
  });

  it("says when something was last paid, and counts", async () => {
    const last = (await ask("When did I last pay the electricity bill?")).reply;
    expect(last).toContain("₹1,800.00");
    expect(last).toContain(dmy(L(12)));
    expect((await ask("how many times did I order from Swiggy this month")).reply).toMatch(/1 time/);
  });

  it("ranks categories and payees", async () => {
    const cat = (await ask("Which category did I spend the most on last month?")).reply;
    expect(cat.split("\n")[1]).toContain("Rent");
    // money in (the salary) is never a category of spending, whatever else is on record
    expect(cat).not.toContain("Salary");
    const payee = (await ask("who did I pay the most last month")).reply;
    expect(payee.split("\n")[1]).toContain("House rent");
  });

  it("compares two periods", async () => {
    const r = (await ask("Compare this month with last month")).reply;
    expect(r).toContain("₹2,649.00");
    expect(r).toContain("₹33,800.00");
    expect(r).toMatch(/down/i);
  });

  it("reads balances, by account", async () => {
    const one = (await ask("What is the balance in my HDFC account?")).reply;
    expect(one).toContain("HDFC Savings");
    const cashReply = (await ask("how much cash do I have")).reply;
    expect(cashReply).toContain("Cash");
    expect(cashReply).toContain("₹2,500.00".replace("2,500", "2,500")); // 5,000 less the 2,500 spent
  });

  it("lists the latest transactions", async () => {
    const r = (await ask("show my last 3 transactions")).reply;
    expect(r.split("\n").length).toBe(4);
  });

  it("says plainly when it finds nothing, and what dates it used", async () => {
    const r = (await ask("how much did I spend on petrol last month")).reply;
    expect(r).toMatch(/found no spending/i);
    expect(r).toContain("last month");
  });

  it("finds a word in a payee's name even when a category of that name exists and is empty", async () => {
    await category("Cafes & coffee");
    const wallet = c.json<{ account: { id: string } }>(await c.req("POST", "/api/accounts", { name: "Wallet", kind: "cash", currency: "INR", openingBalanceMinor: "0", openingDate: "2025-01-01" })).account.id;
    await tx(wallet, "2025-03-10", -320, "Blue Tokai Coffee");
    const r = (await ask("how much did I spend on coffee in March 2025")).reply;
    expect(r).toContain("₹320.00");
  });

  it("counts the payments that have no category yet, not a payee called \"uncategorised\"", async () => {
    const wallet = c.json<{ accounts: { id: string; name: string }[] }>(await c.req("GET", "/api/accounts")).accounts.find((a) => a.name === "Wallet")?.id as string;
    await tx(wallet, "2025-04-02", -120, "Corner Shop");
    await tx(wallet, "2025-04-03", -80, "Chai Stall");
    for (const q of ["How many of my transactions are uncategorized?", "how many transactions have no category", "show me the uncategorised payments"]) {
      const r = (await ask(q)).reply;
      expect(r, q).toMatch(/with no category/);
      expect(r, q).not.toMatch(/found no/i);
    }
    expect((await ask("How many of my transactions are uncategorized?")).reply).toMatch(/\b2 transactions with no category/); // the coffee payment found its category by itself
  });

  it("counts accounts and categories the household has", async () => {
    expect((await ask("How many accounts do I have right now?")).reply).toMatch(/You have 3 accounts: .*HDFC Savings/);
    expect((await ask("How many bank accounts do I have?")).reply).toMatch(/You have 1 bank account: HDFC Savings/);
    expect((await ask("how many categories do I have")).reply).toMatch(/You have \d+ categories/);
  });

  it("does not take over what the other readers answer", async () => {
    expect((await ask("How much can I spend this month?")).reply).toMatch(/left to spend/);
    const added = await ask("add 450 for coffee");
    expect(added.proposals.length).toBe(1);
  });
});
