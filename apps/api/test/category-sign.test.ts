import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** C-052: a category's kind has to fit the direction of the money, on the server and not only in the picker. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
let income = "";
let expense = "";
let transfer = "";
const today = new Date().toLocaleDateString("en-CA");

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  expect(
    (
      await c.req("POST", "/api/auth/register", {
        householdName: "Sign",
        name: "Owner",
        email: "sign@example.com",
        password: "a long sign password",
        currency: "INR",
      })
    ).statusCode,
  ).toBe(201);
  acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "10000000",
      openingDate: "2025-01-01",
    }),
  ).account.id;
  const cat = async (name: string, kind: string) =>
    c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind, parentId: null })).id;
  income = await cat("Pay", "income");
  expense = await cat("Eating out", "expense");
  transfer = await cat("Moves", "transfer");
});
afterAll(async () => close());

const post = (amountMinor: string, categoryId: string | null, payee = "X") =>
  c.req("POST", "/api/transactions", { accountId: acct, postedOn: today, amountMinor, payee, categoryId });

describe("category kind against the direction of the money", () => {
  it("creating: an income category on money out, or an expense category on money in, is refused", async () => {
    expect((await post("-5000", income)).statusCode).toBe(400);
    expect((await post("5000", expense)).statusCode).toBe(400);
  });

  it("creating: the fitting kind, a transfer category either way, and no category at all are fine", async () => {
    expect((await post("-5000", expense)).statusCode).toBe(201);
    expect((await post("5000", income)).statusCode).toBe(201);
    expect((await post("-5000", transfer)).statusCode).toBe(201);
    expect((await post("5000", transfer)).statusCode).toBe(201);
    expect((await post("-5000", null)).statusCode).toBe(201);
  });

  it("editing: choosing a category that does not fit the row's amount is refused, a fitting one is accepted", async () => {
    const id = c.json<{ transaction: { id: string } }>(await post("-7000", null)).transaction.id;
    expect((await c.req("PATCH", `/api/transactions/${id}`, { categoryId: income })).statusCode).toBe(400);
    expect((await c.req("PATCH", `/api/transactions/${id}`, { categoryId: expense })).statusCode).toBe(200);
  });

  it("bulk categorising: rows the category does not fit are left alone, the rest are updated", async () => {
    const out = c.json<{ transaction: { id: string } }>(await post("-100", null, "BULK")).transaction.id;
    const inn = c.json<{ transaction: { id: string } }>(await post("100", null, "BULK")).transaction.id;
    const r = await c.req("POST", "/api/transactions/bulk-categorize", {
      ids: [out, inn],
      categoryId: expense,
    });
    expect(r.statusCode).toBe(200);
    const rows = await app.pool.query("SELECT id, category_id FROM transactions WHERE id = ANY($1)", [
      [out, inn],
    ]);
    const by = new Map(rows.rows.map((x) => [x.id, x.category_id]));
    expect(by.get(out)).toBe(expense);
    expect(by.get(inn)).toBeNull();
  });

  it("a rule that sets a category skips the transactions it does not fit, and still sets the ones it does", async () => {
    const out = c.json<{ transaction: { id: string } }>(await post("-300", null, "SALARYISH")).transaction.id;
    const inn = c.json<{ transaction: { id: string } }>(await post("300", null, "SALARYISH")).transaction.id;
    const rule = await c.req("POST", "/api/rules", {
      name: "Salaryish is pay",
      conditions: { match: "all", items: [{ field: "payee", op: "contains", value: "salaryish" }] },
      actions: [{ type: "set_category", categoryId: income }],
    });
    expect(rule.statusCode).toBe(201);
    const run = await c.req("POST", `/api/rules/${c.json<{ id: string }>(rule).id}/run`, {});
    expect(run.statusCode).toBe(200);
    const rows = await app.pool.query("SELECT id, category_id FROM transactions WHERE id = ANY($1)", [
      [out, inn],
    ]);
    const by = new Map(rows.rows.map((x) => [x.id, x.category_id]));
    expect(by.get(inn)).toBe(income);
    expect(by.get(out)).toBeNull();
  });
});
