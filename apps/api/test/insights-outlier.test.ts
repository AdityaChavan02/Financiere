import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** A payment far above the usual is pointed out, so it can be marked one-time. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
const today = new Date().toLocaleDateString("en-CA");
const pay = async (amountMinor: string, payee: string) => {
  const r = await c.req("POST", "/api/transactions", {
    accountId: acct,
    postedOn: today,
    amountMinor,
    payee,
    memo: "",
  });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
};
const ids = async () =>
  c.json<{ insights: { id: string }[] }>(await c.req("GET", "/api/insights")).insights.map((i) => i.id);

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Outlier",
    name: "Owner",
    email: "out@example.com",
    password: "a long outlier password",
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
  for (let i = 0; i < 9; i++) await pay("-30000", `Daily shop ${i}`);
});
afterAll(async () => close());

describe("a payment far above the usual", () => {
  it("is pointed out, and stops being pointed out once marked one-time", async () => {
    const big = await pay("-45000000", "Jewellery House");
    expect((await ids()).some((i) => i.startsWith("outlier-"))).toBe(true);
    const r = await c.req("PATCH", `/api/transactions/${big}`, { kind: "one_time" });
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect((await ids()).some((i) => i.startsWith("outlier-"))).toBe(false);
  }, 60_000);
});
