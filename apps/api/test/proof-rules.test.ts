import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** C-010: deleting a category must never leave a rule pointing at it (the rule body is JSON, not a foreign key). */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  const r = await c.req("POST", "/api/auth/register", {
    householdName: "Proof",
    name: "Owner",
    email: "proof@example.com",
    password: "a long proof password",
    currency: "INR",
  });
  expect(r.statusCode).toBe(201);
  acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "10000000",
      openingDate: "2025-01-01",
    }),
  ).account.id;
});
afterAll(async () => close());

const makeCategory = async (name: string) =>
  c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense", parentId: null }))
    .id;

const fullRule = async (name: string, categoryId: string) => {
  const r = await c.req("POST", "/api/rules", {
    name,
    conditions: {
      match: "all",
      items: [
        { field: "payee", op: "contains", value: "zomato" },
        { field: "category", op: "not_equals", value: categoryId },
      ],
    },
    actions: [{ type: "set_category", categoryId }],
  });
  expect(r.statusCode).toBe(201);
  return c.json<{ id: string }>(r).id;
};

const listRules = async () =>
  c.json<{ rules: { id: string; actions: { categoryId?: string }[]; conditions: unknown }[] }>(
    await c.req("GET", "/api/rules"),
  ).rules;

describe("deleting a category that a rule uses (C-010)", () => {
  it("with a category to move to, the rule's action AND condition follow, and the rule still runs", async () => {
    const old = await makeCategory("Old food");
    const next = await makeCategory("New food");
    await c.req("POST", "/api/transactions", {
      accountId: acct,
      postedOn: new Date().toLocaleDateString("en-CA"),
      amountMinor: "-45000",
      payee: "ZOMATO ORDER",
      categoryId: old,
    });
    const ruleId = await fullRule("Zomato", old);

    const del = await c.req("DELETE", `/api/categories/${old}?moveTo=${next}`);
    expect(del.statusCode).toBeLessThan(300);

    const rule = (await listRules()).find((r) => r.id === ruleId);
    expect(rule?.actions[0]?.categoryId).toBe(next);
    expect(JSON.stringify(rule?.conditions)).toContain(next);
    expect(JSON.stringify(rule)).not.toContain(old);

    const run = await c.req("POST", `/api/rules/${ruleId}/run`, {});
    expect(run.statusCode).toBe(200);
  }, 60_000);

  it("without one, rules that referred to it are removed (as simple rules always were), not left dangling", async () => {
    const gone = await makeCategory("Short lived");
    const kept = await makeCategory("Stays");
    const dependent = await fullRule("Depends on it", gone);
    const unrelated = await fullRule("Does not", kept);

    const del = await c.req("DELETE", `/api/categories/${gone}`);
    expect(del.statusCode).toBeLessThan(300);

    const ids = (await listRules()).map((r) => r.id);
    expect(ids).not.toContain(dependent);
    expect(ids).toContain(unrelated);
    expect((await c.req("POST", `/api/rules/${unrelated}/run`, {})).statusCode).toBe(200);
  }, 60_000);

  it("split parts move with the category", async () => {
    const old = await makeCategory("Split old");
    const next = await makeCategory("Split new");
    const other = await makeCategory("Split other");
    const tx = c.json<{ transaction: { id: string } }>(
      await c.req("POST", "/api/transactions", {
        accountId: acct,
        postedOn: new Date().toLocaleDateString("en-CA"),
        amountMinor: "-100000",
        payee: "SUPERMARKET",
      }),
    ).transaction.id;
    const split = await c.req("PUT", `/api/transactions/${tx}/splits`, {
      parts: [
        { amountMinor: "-60000", categoryId: old },
        { amountMinor: "-40000", categoryId: other },
      ],
    });
    expect(split.statusCode).toBeLessThan(300);

    await c.req("DELETE", `/api/categories/${old}?moveTo=${next}`);
    const rows = await app.pool.query(
      "SELECT category_id FROM transaction_splits WHERE transaction_id = $1",
      [tx],
    );
    expect(rows.rows.map((r) => r.category_id).sort()).toEqual([next, other].sort());
  }, 60_000);
});
