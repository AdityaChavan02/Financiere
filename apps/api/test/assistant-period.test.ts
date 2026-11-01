import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectIntent } from "../src/agent/local-intent.js";
import { Client, freshApp } from "./helpers.js";

/** "How much did I spend on X last month" must be answered with last month's figures, not this month's. */
describe("reading the period in a spending question", () => {
  it("takes the period from anywhere in the question and strips it from the thing searched for", () => {
    expect(detectIntent("How much did I spend on groceries last month?")).toMatchObject({
      kind: "spent_on",
      term: "groceries",
      period: "last month",
    });
    expect(detectIntent("how much did I spend on fuel this year")).toMatchObject({
      term: "fuel",
      period: "this year",
    });
    expect(detectIntent("How much did I spend on groceries?")).toMatchObject({
      term: "groceries",
      period: "this month",
    });
  });

  it("does not guess at a period it cannot answer", () => {
    expect(detectIntent("how much did I spend on groceries yesterday")).toMatchObject({
      kind: "spent_on",
      period: "unsupported",
    });
    expect(detectIntent("how much did I spend on groceries last week")).toMatchObject({
      period: "unsupported",
    });
  });
});

describe("the answer", () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let c: Client;
  const ask = async (message: string) =>
    c.json<{ reply: string }>(await c.req("POST", "/api/agent/messages", { message })).reply;
  const monthOffset = (back: number, dayOfMonth: number) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - back);
    d.setDate(dayOfMonth);
    return d.toLocaleDateString("en-CA");
  };

  beforeAll(async () => {
    ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
    c = new Client(app);
    await c.req("POST", "/api/auth/register", {
      householdName: "Periods",
      name: "Owner",
      email: "periods@example.com",
      password: "a long test password",
      currency: "INR",
    });
    const bank = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name: "Bank",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2024-01-01",
      }),
    ).account.id;
    const post = (postedOn: string, amountMinor: string) =>
      c.req("POST", "/api/transactions", {
        accountId: bank,
        postedOn,
        amountMinor,
        payee: "BIGBASKET GROCERIES",
        memo: "",
      });
    await post(new Date().toLocaleDateString("en-CA"), "-100000"); // this month: 1,000
    await post(monthOffset(1, 10), "-250000"); // last month: 2,500
    await post(monthOffset(1, 20), "-250000"); // last month: 2,500 more
  });
  afterAll(async () => close());

  it("this month, last month and last week (which dates it used is said, and the sum depends on today)", async () => {
    expect(await ask("How much did I spend on groceries?")).toMatch(/This month you spent ₹1,000/);
    const last = await ask("How much did I spend on groceries last month?");
    expect(last).toMatch(/Last month you spent ₹5,000/);
    expect(last).toMatch(/2 transactions/);
    // "last week" is understood now; it is not refused
    expect(await ask("How much did I spend on groceries last week?")).toMatch(/^Last week you (spent ₹|found no spending)|found no spending .*last week/i);
  });
});
