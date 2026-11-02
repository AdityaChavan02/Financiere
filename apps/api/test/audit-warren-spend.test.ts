import type { FastifyInstance } from "fastify";
import { todayIn } from "@financer/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * Audit of the figures Warren gives for "how much did I spend", set against the screens that show the same quantity
 * (Home "spent this month", the budget's "spent", the account balance). Every scenario is built through the API, the
 * screen figure is read from the API that the screen uses, and Warren's answer is read from the chat reply.
 * An independent expected value is written from the product's own rule (packages/core definitions.ts: "spent: money
 * that went out, less refunds in the same expense categories"; one-time purchases are left out of the spending
 * measures on purpose, see HomeBlocks; a split is spent in its parts' categories; foreign money is converted to the
 * home currency). A proven defect is `it.fails` and states the CORRECT behaviour.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let groceries = "";
let dining = "";
let household = "";
let hdfc = "";
let usd = "";

const today = todayIn("Asia/Kolkata");
const day1 = `${today.slice(0, 8)}01`;
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const rupees = (minor: number) => inr.format(minor / 100);

const category = async (name: string) => {
  const list = c.json<{ categories: { id: string; name: string }[] }>(await c.req("GET", "/api/categories")).categories;
  const have = list.find((x) => x.name === name);
  if (have) return have.id;
  return c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense", parentId: null })).id;
};
const tx = async (accountId: string, postedOn: string, amountMinor: string, extra: Record<string, unknown> = {}) => {
  const r = await c.req("POST", "/api/transactions", { accountId, postedOn, amountMinor, payee: "Shop", memo: "", ...extra });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
};
const ask = async (message: string) => c.json<{ reply: string }>(await c.req("POST", "/api/agent/messages", { message })).reply;
/** What a budget read says a category spent: on its budget line, or among the spending with no budget. */
const spentIn = (body: { lines: { categoryId: string; spentMinor: string }[]; unbudgeted: { categoryId: string; spentMinor: string }[] }, catId: string) =>
  body.lines.find((l) => l.categoryId === catId)?.spentMinor ?? body.unbudgeted.find((l) => l.categoryId === catId)?.spentMinor ?? "0";
/** A credit that gives back part of a purchase, matched the way a person matches it (POST /api/refunds). */
const refund = async (refundTxId: string, originalTxId: string) => {
  const r = await c.req("POST", "/api/refunds", { refundTxId, originalTxId });
  expect(r.statusCode, r.body).toBeLessThan(300);
};
const home = async () => c.json<{ overview: { totalSpentMinor: string; spentMinor: string } }>(await c.req("GET", "/api/home")).overview;

/** Wipes the household's payments (the accounts and categories stay) so each scenario starts empty. */
const reset = async () => {
  await app.pool.query("DELETE FROM transactions WHERE household_id = (SELECT household_id FROM users LIMIT 1)");
};

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "100000", RATE_LIMIT_PER_MINUTE: "100000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  expect((await c.req("POST", "/api/auth/register", { householdName: "Audit spend", name: "Owner", email: "spend@example.com", password: "an audit spend password", currency: "INR" })).statusCode).toBe(201);
  hdfc = c.json<{ account: { id: string } }>(await c.req("POST", "/api/accounts", { name: "HDFC Savings", kind: "bank", currency: "INR", openingBalanceMinor: "50000000", openingDate: "2025-01-01" })).account.id;
  usd = c.json<{ account: { id: string } }>(await c.req("POST", "/api/accounts", { name: "Travel Card", kind: "bank", currency: "USD", openingBalanceMinor: "0", openingDate: "2025-01-01" })).account.id;
  groceries = await category("Groceries");
  dining = await category("Dining out");
  household = await category("Household");
}, 120_000);
afterAll(async () => close());

describe("baseline: the screen figures agree with each other", () => {
  it("a plain month with one purchase: Warren and Home say the same", async () => {
    await reset();
    await tx(hdfc, day1, "-200000", { categoryId: groceries });
    const h = await home();
    expect(h.totalSpentMinor).toBe("200000");
    expect(await ask("how much did I spend this month?")).toContain(rupees(200000));
  });

  it("the account balance Warren reports is the balance the accounts screen shows", async () => {
    await reset();
    await tx(hdfc, day1, "-123456", { categoryId: groceries });
    const accounts = c.json<{ accounts: { name: string; balanceMinor: string }[] }>(await c.req("GET", "/api/accounts")).accounts;
    const bal = accounts.find((a) => a.name === "HDFC Savings")?.balanceMinor;
    expect(bal).toBe("49876544");
    expect(await ask("how much is in my HDFC Savings account?")).toContain(rupees(49876544));
  });
});

describe("refunds", () => {
  it("a refund in the same expense category reduces what was spent, on Home and the budget", async () => {
    await reset();
    const buy = await tx(hdfc, day1, "-200000", { categoryId: groceries });
    const back = await tx(hdfc, day1, "50000", { payee: "Refund" });
    await refund(back, buy);
    expect((await home()).totalSpentMinor).toBe("150000");
    const budget = c.json<any>(await c.req("GET", `/api/budgets?month=${today.slice(0, 7)}`));
    expect(spentIn(budget, groceries)).toBe("150000");
  });

  // F-W1: definitions.ts "Spent: money that went out, less refunds in the same expense categories". Warren's total
  // counts only the debits (transaction.summary direction "out" sums amount < 0), so the refund is not taken off.
  it("F-W1 (fixed): Warren's spent this month takes the refund off, as Home and the budget do", async () => {
    await reset();
    const buy = await tx(hdfc, day1, "-200000", { categoryId: groceries });
    const back = await tx(hdfc, day1, "50000", { payee: "Refund" });
    await refund(back, buy);
    const reply = await ask("how much did I spend this month?");
    expect(reply).toContain(rupees(150000));
    expect(reply).not.toContain(rupees(200000));
  });
});

describe("one-time purchases", () => {
  // F-W2: the Home "spent" (totalSpentMinor) leaves one-time purchases out, and shows them as "of one-time" beside it
  // (HomeBlocks: "left out of averages and budgets on purpose"). Warren's spent counts them.
  it("Home leaves a one-time purchase out of spent and shows it apart", async () => {
    await reset();
    await tx(hdfc, day1, "-200000", { categoryId: groceries });
    await tx(hdfc, day1, "-30000", { categoryId: dining, kind: "one_time" });
    const h = c.json<{ overview: { totalSpentMinor: string; oneTimeMinor: string } }>(await c.req("GET", "/api/home")).overview;
    expect(h.totalSpentMinor).toBe("200000");
    expect(h.oneTimeMinor).toBe("30000");
  });

  it("F-W2 (fixed): Warren's spent this month leaves a one-time purchase out, as Home's spent does", async () => {
    await reset();
    await tx(hdfc, day1, "-200000", { categoryId: groceries });
    await tx(hdfc, day1, "-30000", { categoryId: dining, kind: "one_time" });
    const reply = await ask("how much did I spend this month?");
    expect(reply).toContain(rupees(200000));
    expect(reply).not.toContain(rupees(230000));
  });
});

describe("split payments", () => {
  // F-W3: a split's parts carry the categories (analytics_lines reads the parts, the budget too). The parent row keeps one
  // category of its own (the database gives it the Groceries category here), and Warren's category filter reads that
  // parent row, so the whole 1,000 is counted under Groceries and the 400 that is Household is counted there as well.
  it("a split is spent in its parts' categories on the budget", async () => {
    await reset();
    const parent = await tx(hdfc, day1, "-100000", { categoryId: null, payee: "Supermarket" });
    const r = await c.req("PUT", `/api/transactions/${parent}/splits`, {
      parts: [
        { amountMinor: "-60000", categoryId: groceries, memo: "" },
        { amountMinor: "-40000", categoryId: household, memo: "" },
      ],
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
    const budget = c.json<any>(await c.req("GET", `/api/budgets?month=${today.slice(0, 7)}`));
    expect(spentIn(budget, groceries)).toBe("60000");
  });

  it.fails("F-W3: Warren finds the part of a split bill that is in Groceries", async () => {
    await reset();
    const parent = await tx(hdfc, day1, "-100000", { categoryId: null, payee: "Supermarket" });
    const r = await c.req("PUT", `/api/transactions/${parent}/splits`, {
      parts: [
        { amountMinor: "-60000", categoryId: groceries, memo: "" },
        { amountMinor: "-40000", categoryId: household, memo: "" },
      ],
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
    const reply = await ask("how much did I spend on groceries this month?");
    expect(reply).toContain(rupees(60000));
  });
});

describe("money in another currency", () => {
  // F-W4: the household is in INR. Home converts a USD payment at the stored rate (analytics home_minor); Warren adds
  // the cents of the USD account as if they were paise and prints them as rupees.
  it("Home converts a dollar payment to rupees at the stored rate", async () => {
    await reset();
    const r = await c.req("PUT", "/api/exchange-rates", { from: "USD", to: "INR", date: day1, rate: "83" });
    expect(r.statusCode, r.body).toBeLessThan(300);
    await tx(usd, day1, "-10000", { categoryId: dining, payee: "Hotel" });
    expect((await home()).totalSpentMinor).toBe("830000");
  });

  it.fails("F-W4: Warren's spent this month converts a dollar payment to rupees (Home gives Rs 8,300)", async () => {
    await reset();
    const r = await c.req("PUT", "/api/exchange-rates", { from: "USD", to: "INR", date: day1, rate: "83" });
    expect(r.statusCode, r.body).toBeLessThan(300);
    await tx(usd, day1, "-10000", { categoryId: dining, payee: "Hotel" });
    const reply = await ask("how much did I spend this month?");
    expect(reply).toContain(rupees(830000));
    expect(reply).not.toContain(rupees(10000));
  });
});
