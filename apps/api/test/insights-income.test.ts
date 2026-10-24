import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** Insights must not raise alarms the calendar causes: a salary that arrives late, or two small identical payments. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let bank = "";

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};
/** The first day of the month `back` months ago. */
const firstOfMonth = (back: number) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - back);
  return d.toLocaleDateString("en-CA");
};
const post = (postedOn: string, amountMinor: string, payee: string) =>
  c.req("POST", "/api/transactions", { accountId: bank, postedOn, amountMinor, payee, memo: "" });
const insights = async () =>
  c.json<{ insights: { id: string; tone: string; title: string; detail: string }[] }>(
    await c.req("GET", "/api/insights"),
  ).insights;

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Late salary",
    name: "Owner",
    email: "late@example.com",
    password: "a long test password",
    currency: "INR",
  });
  bank = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Bank",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2025-01-01",
    }),
  ).account.id;
  await c.req("PATCH", "/api/settings", { set: { insightMinDayOfMonth: 1 } });
  // three earlier months: salary of 100,000 and rent of 40,000, both on the 1st
  for (const back of [1, 2, 3]) {
    await post(firstOfMonth(back), "10000000", "ACME PAYROLL");
    await post(firstOfMonth(back), "-4000000", "RENT");
  }
});
afterAll(async () => close());

describe("a salary that has not arrived yet", () => {
  it("is not a shortfall: no percentage of income, no 'spent more than came in', just a plain note", async () => {
    await post(day(0), "80000", "BANK INTEREST"); // 800 in, salary still to come
    await post(day(0), "-500000", "GROCERY STORE"); // 5,000 out
    const ins = await insights();
    expect(ins.find((i) => i.id === "overspending")).toBeUndefined();
    expect(ins.find((i) => i.id === "saving-rate")).toBeUndefined();
    const note = ins.find((i) => i.id === "income-pending");
    expect(note?.tone).toBe("info");
    expect(note?.title).toMatch(/income/i);
    expect(JSON.stringify(ins)).not.toMatch(/-\d+% of income/);
  });

  it("still warns once most of the usual income is in and spending really is ahead of it", async () => {
    await post(day(0), "10000000", "ACME PAYROLL");
    await post(day(0), "-12000000", "NEW SOFA AND TV");
    const ins = await insights();
    expect(ins.find((i) => i.id === "income-pending")).toBeUndefined();
    expect(ins.find((i) => i.id === "overspending")?.tone).toBe("watch");
  });
});

describe("two small identical payments", () => {
  it("are not called a double charge, until the household lowers the floor", async () => {
    await post(day(-2), "-15000", "METRO RECHARGE");
    await post(day(-1), "-15000", "METRO RECHARGE");
    const dup = (list: { id: string }[]) => list.some((i) => i.id.toLowerCase().startsWith("dup-metro"));
    expect(dup(await insights())).toBe(false);
    await c.req("PATCH", "/api/settings", { set: { duplicateChargeMinAmount: 0 } });
    expect(dup(await insights())).toBe(true);
  });
});
