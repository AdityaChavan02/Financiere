import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** Two people editing the same transaction: the second one is told, not silently allowed to overwrite. */
let app: FastifyInstance;
let close: () => Promise<void>;
let a: Client;
let b: Client;
let id = "";

beforeAll(async () => {
  ({ app, close } = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  a = new Client(app);
  await a.req("POST", "/api/auth/register", {
    householdName: "Home",
    name: "Asha",
    email: "asha@example.com",
    password: "a long enough password 1",
  });
  const inv = await a.req("POST", "/api/members/invitations", { email: "b@example.com", role: "member" });
  const token = a.json<{ path: string }>(inv).path.split("token=")[1] as string;
  b = new Client(app);
  await b.req("POST", "/api/auth/accept-invitation", {
    token,
    name: "Bhavna",
    password: "another long password 1",
  });
  const acc = a.json<{ account: { id: string } }>(
    await a.req("POST", "/api/accounts", {
      name: "Joint",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2026-01-01",
    }),
  ).account.id;
  id = a.json<{ transaction: { id: string } }>(
    await a.req("POST", "/api/transactions", {
      accountId: acc,
      postedOn: "2026-02-01",
      amountMinor: "-10000",
      payee: "Corner shop",
      memo: "",
    }),
  ).transaction.id;
});
afterAll(async () => close());

describe("editing the same transaction", () => {
  it("lets the second person know, and keeps the first person's correction", async () => {
    const get = async (c: Client) =>
      c
        .json<{ transactions: { id: string; updatedAt: string; memo: string }[] }>(
          await c.req("GET", "/api/transactions?limit=10"),
        )
        .transactions.find((t) => t.id === id) as { updatedAt: string; memo: string };
    const seenByA = await get(a);
    const seenByB = await get(b);
    expect(seenByA.updatedAt).toMatch(/\.\d{6}Z$/);

    // A saves first
    const first = await a.req("PATCH", `/api/transactions/${id}`, {
      memo: "paid in cash",
      expectedUpdatedAt: seenByA.updatedAt,
    });
    expect(first.statusCode).toBe(200);

    // B, still looking at the old version, is refused
    const second = await b.req("PATCH", `/api/transactions/${id}`, {
      memo: "something else",
      expectedUpdatedAt: seenByB.updatedAt,
    });
    expect(second.statusCode).toBe(409);
    expect((await get(a)).memo).toBe("paid in cash");

    // after reloading, B's edit goes through
    const fresh = await get(b);
    const third = await b.req("PATCH", `/api/transactions/${id}`, {
      memo: "paid in cash, receipt kept",
      expectedUpdatedAt: fresh.updatedAt,
    });
    expect(third.statusCode).toBe(200);
  });

  it("still accepts an edit that does not ask to be checked", async () => {
    const r = await b.req("PATCH", `/api/transactions/${id}`, { notes: "plain edit" });
    expect(r.statusCode).toBe(200);
  });

  it("says not found, not conflict, for a record that is not there", async () => {
    const r = await b.req("PATCH", "/api/transactions/00000000-0000-4000-8000-000000000000", {
      memo: "x",
      expectedUpdatedAt: "2026-01-01T00:00:00.000000Z",
    });
    expect(r.statusCode).toBe(404);
  });
});
