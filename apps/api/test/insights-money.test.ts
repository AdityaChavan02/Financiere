import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** G-P3: where loan payments went, money put into investments, and a currency transfer whose rate looks off. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const today = new Date().toLocaleDateString("en-CA");
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toLocaleDateString("en-CA");
const account = async (body: Record<string, unknown>) => {
  const r = await c.req("POST", "/api/accounts", {
    currency: "INR",
    openingDate: "2020-01-01",
    openingBalanceMinor: "0",
    ...body,
  });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ account: { id: string } }>(r).account.id;
};
const tx = async (body: Record<string, unknown>) => {
  const r = await c.req("POST", "/api/transactions", { postedOn: today, memo: "", ...body });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
};
const insights = async () =>
  c.json<{ insights: { id: string; title: string; kind: string }[] }>(await c.req("GET", "/api/insights"))
    .insights;

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Money insights",
    name: "Owner",
    email: "mi@example.com",
    password: "a long insights password",
    currency: "INR",
  });
});
afterAll(async () => close());

describe("loan interest", () => {
  it("says how much of the last year's loan payments was interest, from the loan's own schedule", async () => {
    expect((await insights()).some((i) => i.id === "loan-interest")).toBe(false);
    await account({
      name: "Car loan",
      kind: "loan",
      subtype: "auto",
      openingBalanceMinor: "-100000000",
      details: { rateBp: 1000, termMonths: 36, startDate: ago(200), originalPrincipalMinor: "100000000" },
    });
    const found = (await insights()).find((i) => i.id === "loan-interest");
    expect(found?.kind).toBe("regular");
    expect(found?.title).toMatch(/of your loan payments in the last year was interest/);
  });
});

describe("money put into investments", () => {
  it("is named once as kept, not spent, and only when there is some", async () => {
    const bank = await account({ name: "Salary account", kind: "bank" });
    expect((await insights()).some((i) => i.id === "invested-split")).toBe(false);
    await tx({
      accountId: bank,
      amountMinor: "-500000",
      payee: "SIP Mutual Fund",
      kind: "investment_contribution",
    });
    const found = (await insights()).find((i) => i.id === "invested-split");
    expect(found?.kind).toBe("saving");
    expect(found?.title).toMatch(/went into investments this month/);
  });
});

describe("a currency transfer whose own rate is off", () => {
  it("is pointed out when the two amounts imply a rate far from the rate on file, and not when they agree", async () => {
    const inr = await account({ name: "INR current", kind: "bank" });
    const usd = await account({ name: "USD account", kind: "bank", currency: "USD" });
    expect(
      (await c.req("PUT", "/api/exchange-rates", { from: "USD", to: "INR", date: ago(1), rate: "83" }))
        .statusCode,
    ).toBeLessThan(300);
    // 100.00 USD for 8,300.00 INR is the rate on file: nothing to say
    const out1 = await tx({ accountId: inr, amountMinor: "-830000", payee: "To USD" });
    const in1 = await tx({ accountId: usd, amountMinor: "10000", payee: "From INR" });
    expect(
      (await c.req("POST", "/api/transfers", { inflowTransactionId: in1, outflowTransactionId: out1 }))
        .statusCode,
    ).toBe(201);
    expect((await insights()).some((i) => i.id.startsWith("fx-mismatch"))).toBe(false);
    // 100.00 USD for 8,880.00 INR is 7% off the rate on file, inside the 10% a transfer may be linked at
    const out2 = await tx({ accountId: inr, amountMinor: "-888000", payee: "To USD again" });
    const in2 = await tx({ accountId: usd, amountMinor: "10000", payee: "From INR again" });
    expect(
      (await c.req("POST", "/api/transfers", { inflowTransactionId: in2, outflowTransactionId: out2 }))
        .statusCode,
    ).toBe(201);
    const found = (await insights()).find((i) => i.id.startsWith("fx-mismatch"));
    expect(found?.title).toMatch(/INR to USD|USD to INR/);
    expect(found?.title).toMatch(/away from the rate on file/);
  });
});
