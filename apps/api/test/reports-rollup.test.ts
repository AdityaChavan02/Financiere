import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** Where it went rolls up to the top-level category; a financial year knows which months have not begun. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let parent = "";
const today = new Date().toLocaleDateString("en-CA");

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Rollup",
    name: "Owner",
    email: "roll@example.com",
    password: "a long rollup password",
    currency: "INR",
  });
  const acct = c.json<{ account: { id: string } }>(
    await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2020-01-01",
    }),
  ).account.id;
  const make = async (name: string, parentId: string | null) =>
    c.json<{ id: string }>(await c.req("POST", "/api/categories", { name, kind: "expense", parentId })).id;
  parent = await make("Rollup food", null);
  const groceries = await make("Rollup groceries", parent);
  const dining = await make("Rollup dining", parent);
  for (const [cat, amt] of [
    [groceries, "-30000"],
    [dining, "-20000"],
    [parent, "-5000"],
  ] as const)
    await c.req("POST", "/api/transactions", {
      accountId: acct,
      postedOn: today,
      amountMinor: amt,
      payee: "x",
      memo: "",
      categoryId: cat,
    });
});
afterAll(async () => close());

describe("reports", () => {
  it("rolls the donut up to the top-level category: three slices of food are one", async () => {
    const d = c.json<{ spendingByCategory: { categoryId: string | null; totalMinor: string }[] }>(
      await c.req("GET", "/api/reports/dashboard"),
    );
    const food = d.spendingByCategory.filter((s) => s.categoryId === parent);
    expect(food).toHaveLength(1);
    expect(food[0]?.totalMinor).toBe("55000");
  }, 60_000);

  it("marks financial-year months that have not begun, and compares like with like", async () => {
    const y = c.json<{
      elapsedMonths: number;
      months: { month: string; future: boolean }[];
      previous: { sameMonths: { keptMinor: string }; totals: { keptMinor: string } };
    }>(await c.req("GET", "/api/reports/fiscal-year"));
    expect(y.months).toHaveLength(12);
    expect(y.months.filter((m) => !m.future)).toHaveLength(y.elapsedMonths);
    expect(y.months.find((m) => m.month === today.slice(0, 7))?.future).toBe(false);
    expect(y.previous.sameMonths.keptMinor).toBeDefined();
  }, 60_000);
});
