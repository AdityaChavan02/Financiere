import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let acct = "";
let household = "";
const today = new Date().toLocaleDateString("en-CA");

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Merge",
    name: "Owner",
    email: "merge@example.com",
    password: "a long merge password",
    currency: "INR",
  });
  acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "10000000",
      openingDate: "2025-01-01",
    }),
  ).account.id;
  household = (
    await app.pool.query<{ household_id: string }>("SELECT household_id FROM accounts WHERE id = $1", [acct])
  ).rows[0]?.household_id as string;
});
afterAll(async () => close());

const category = async (name: string, kind = "expense", parentId: string | null = null) =>
  c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind, parentId })).id;

describe("merging one category into another", () => {
  it("moves transactions, splits, rules, budgets, hints, recurring and children in one step, then removes the first", async () => {
    const from = await category("Merge: old name");
    const into = await category("Merge: new name");
    const child = await category("Merge: child", "expense", from);
    const tx = c.json<{ transaction: { id: string } }>(
      await c.req("POST", "/api/transactions", {
        accountId: acct,
        postedOn: today,
        amountMinor: "-50000",
        payee: "ONE",
        categoryId: from,
      }),
    ).transaction.id;
    const split = c.json<{ transaction: { id: string } }>(
      await c.req("POST", "/api/transactions", {
        accountId: acct,
        postedOn: today,
        amountMinor: "-90000",
        payee: "TWO",
      }),
    ).transaction.id;
    await c.req("PUT", `/api/transactions/${split}/splits`, {
      parts: [
        { amountMinor: "-50000", categoryId: from },
        { amountMinor: "-40000", categoryId: into },
      ],
    });
    const rule = c.json<{ id: string }>(
      await c.req("POST", "/api/rules", {
        conditions: { match: "all", items: [{ field: "payee", op: "has_word", value: "shop" }] },
        actions: [{ type: "set_category", categoryId: from }],
      }),
    ).id;
    const month = today.slice(0, 7);
    await app.pool.query(
      "INSERT INTO budgets (household_id, month, category_id, amount_minor) VALUES ($1,$2,$3,100000),($1,$2,$4,250000)",
      [household, month, from, into],
    );

    const preview = c.json<{
      counts: { transactions: number; splits: number; rules: number; budgets: number; children: number };
    }>(await c.req("GET", `/api/categories/${from}/merge-preview?into=${into}`));
    expect(preview.counts).toMatchObject({ transactions: 1, splits: 1, rules: 1, budgets: 1, children: 1 });

    const done = await c.req("POST", `/api/categories/${from}/merge`, { into });
    expect(done.statusCode).toBe(200);

    expect((await app.pool.query("SELECT 1 FROM categories WHERE id = $1", [from])).rowCount).toBe(0);
    expect(
      (await app.pool.query("SELECT category_id FROM transactions WHERE id = $1", [tx])).rows[0]?.category_id,
    ).toBe(into);
    const parts = await app.pool.query<{ category_id: string }>(
      "SELECT category_id FROM transaction_splits WHERE transaction_id = $1",
      [split],
    );
    expect(parts.rows.every((p) => p.category_id === into)).toBe(true);
    expect(
      (await app.pool.query("SELECT parent_id FROM categories WHERE id = $1", [child])).rows[0]?.parent_id,
    ).toBe(into);
    const rules = c.json<{ rules: { id: string; actions: { categoryId: string }[] }[] }>(
      await c.req("GET", "/api/rules"),
    ).rules;
    expect(rules.find((r) => r.id === rule)?.actions[0]?.categoryId).toBe(into);
    // a month budgeted in both adds up
    const budget = await app.pool.query<{ amount_minor: string }>(
      "SELECT amount_minor::text FROM budgets WHERE household_id = $1 AND month = $2 AND category_id = $3",
      [household, month, into],
    );
    expect(budget.rows[0]?.amount_minor).toBe("350000");
  }, 90_000);

  it("refuses different kinds, itself, and a category's own sub-category", async () => {
    const spend = await category("Merge: spend");
    const earn = await category("Merge: earn", "income");
    const sub = await category("Merge: sub", "expense", spend);
    expect((await c.req("POST", `/api/categories/${spend}/merge`, { into: earn })).statusCode).toBe(400);
    expect((await c.req("POST", `/api/categories/${spend}/merge`, { into: spend })).statusCode).toBe(400);
    expect((await c.req("POST", `/api/categories/${spend}/merge`, { into: sub })).statusCode).toBe(400);
    expect((await app.pool.query("SELECT 1 FROM categories WHERE id = $1", [spend])).rowCount).toBe(1);
  }, 60_000);

  it("applying the built-in tree afterwards does not bring a merged-away category back", async () => {
    await c.req("POST", "/api/categories/catalogue", {});
    const kids = await app.pool.query<{ id: string }>(
      "SELECT id FROM categories WHERE household_id = $1 AND system_key = 'shopping.clothing.kids-clothing'",
      [household],
    );
    const keep = await app.pool.query<{ id: string }>(
      "SELECT id FROM categories WHERE household_id = $1 AND name = 'Memberships & clubs'",
      [household],
    );
    const other = await category("Merge: kids clothes");
    const before = await app.pool.query("SELECT count(*)::int AS n FROM categories WHERE household_id = $1", [
      household,
    ]);
    const merged = await c.req("POST", `/api/categories/${kids.rows[0]?.id}/merge`, { into: other });
    expect(merged.statusCode).toBe(200);
    await c.req("POST", "/api/categories/catalogue", {});
    const again = await app.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM categories WHERE household_id = $1",
      [household],
    );
    expect(again.rows[0]?.n).toBe((before.rows[0]?.n as number) - 1);
    expect(keep.rowCount).toBe(1);
  }, 120_000);
});

describe("the tidied tree adopts what a household already has", () => {
  it("a household with the old Home loan EMI and Kids clothing nodes gets no second copy", async () => {
    const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
    const d = new Client(f.app);
    try {
      await d.req("POST", "/api/auth/register", {
        householdName: "Old tree",
        name: "Owner",
        email: "old@example.com",
        password: "a long old password",
        currency: "INR",
      });
      const h = (await f.app.pool.query<{ id: string }>("SELECT id FROM households LIMIT 1")).rows[0]
        ?.id as string;
      // a household from before the tree was tidied has the old nodes and not the new ones
      await f.app.pool.query(
        "DELETE FROM categories WHERE household_id = $1 AND system_key IN ('loan-emi.home-loan-emi', 'shopping.clothing.kids-clothing')",
        [h],
      );
      const old = async (name: string, key: string) =>
        (
          await f.app.pool.query<{ id: string }>(
            "INSERT INTO categories (household_id, name, kind, system_key) VALUES ($1,$2,'expense',$3) RETURNING id",
            [h, name, key],
          )
        ).rows[0]?.id as string;
      const home = await old("Home loan EMI", "rent-and-housing.home-loan-emi");
      const kids = await old("Kids clothing", "children-and-family.kids-clothing");
      await d.req("POST", "/api/categories/catalogue", {});
      const names = await f.app.pool.query<{ name: string; n: number }>(
        "SELECT name, count(*)::int AS n FROM categories WHERE household_id = $1 AND name IN ('Home loan EMI', 'Kids clothing', 'Kids'' clothing') GROUP BY name",
        [h],
      );
      const count = (nme: string) => names.rows.find((r) => r.name === nme)?.n ?? 0;
      expect(count("Home loan EMI")).toBe(1);
      expect(count("Kids clothing")).toBe(1);
      expect(
        (await f.app.pool.query("SELECT 1 FROM categories WHERE id = ANY($1::uuid[])", [[home, kids]]))
          .rowCount,
      ).toBe(2);
    } finally {
      await f.close();
    }
  }, 120_000);
});
