import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** "Usual" is the middle of at least three completed months, and a half-month at the start of the data never counts. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
let cafes = "";

const monthDay = (monthsBack: number, day: number) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - monthsBack);
  d.setDate(day);
  return d.toLocaleDateString("en-CA");
};
const spend = async (postedOn: string, amountMinor: string, payee: string) => {
  const r = await c.req("POST", "/api/transactions", {
    accountId: acct,
    postedOn,
    amountMinor,
    payee,
    memo: "",
    categoryId: cafes,
  });
  expect(r.statusCode, r.body).toBe(201);
};
const rises = async () =>
  c
    .json<{ insights: { id: string }[] }>(await c.req("GET", "/api/insights"))
    .insights.filter((i) => i.id.startsWith("rise-"));

beforeEach(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Baseline",
    name: "Owner",
    email: "base@example.com",
    password: "a long baseline password",
    currency: "INR",
  });
  acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2020-01-01",
    }),
  ).account.id;
  cafes = c.json<{ id: string }>(
    await c.req("POST", "/api/categories", { name: "Baseline cafes", kind: "expense", parentId: null }),
  ).id;
});
afterEach(async () => close());

describe("the baseline behind every 'above usual'", () => {
  it("says nothing with only two completed months, and speaks once there are three", async () => {
    await spend(monthDay(2, 1), "-20000", "Cafe Past");
    await spend(monthDay(1, 1), "-20000", "Cafe Past");
    await spend(monthDay(0, 1), "-400000", "Cafe Binge");
    expect(await rises()).toHaveLength(0);

    await spend(monthDay(3, 1), "-20000", "Cafe Past");
    expect((await rises()).length).toBeGreaterThan(0);
  }, 60_000);

  it("does not count a month the data only half covers as a usual month", async () => {
    // the data starts on the 20th three months back: that month is half a month, so only two whole months precede this one
    await spend(monthDay(3, 20), "-20000", "Cafe Past");
    await spend(monthDay(2, 1), "-20000", "Cafe Past");
    await spend(monthDay(1, 1), "-20000", "Cafe Past");
    await spend(monthDay(0, 1), "-400000", "Cafe Binge");
    expect(await rises()).toHaveLength(0);
  }, 60_000);
});
