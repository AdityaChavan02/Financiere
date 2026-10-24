import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** Income, spent and kept mean one thing on every screen (packages/core/src/definitions.ts). */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const today = new Date().toLocaleDateString("en-CA");

async function post(
  accountId: string,
  amountMinor: string,
  payee: string,
  categoryId?: string,
): Promise<string> {
  const r = await c.req("POST", "/api/transactions", {
    accountId,
    postedOn: today,
    amountMinor,
    payee,
    memo: "",
    ...(categoryId ? { categoryId } : {}),
  });
  expect(r.statusCode, r.body).toBe(201);
  return c.json<{ transaction: { id: string } }>(r).transaction.id;
}

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "Definitions",
    name: "Owner",
    email: "def@example.com",
    password: "a long definitions password",
    currency: "INR",
  });
});
afterAll(async () => close());

describe("one meaning of income, spent and kept", () => {
  it("a linked refund lowers spending and is not income; a transfer credit is neither; an unsorted credit is income", async () => {
    const acct = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name: "Main",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2025-01-01",
      }),
    ).account.id;
    const cats = c.json<{ categories: { id: string; name: string; kind: string }[] }>(
      await c.req("GET", "/api/categories"),
    ).categories;
    const salary = cats.find((x) => x.kind === "income") as { id: string };
    const transfer = cats.find((x) => x.kind === "transfer") as { id: string };
    const food = c.json<{ id: string }>(
      await c.req("POST", "/api/categories", { name: "Definitions food", kind: "expense", parentId: null }),
    ).id;

    await post(acct, "100000", "ACME PAYROLL", salary.id); // income
    await post(acct, "50000", "UNSORTED CREDIT"); // income: cannot be told otherwise
    const dinner = await post(acct, "-30000", "RESTAURANT", food); // spent
    const refund = await post(acct, "10000", "RESTAURANT REFUND"); // comes back: undoes part of the dinner
    const link = await c.req("POST", "/api/refunds", { refundTxId: refund, originalTxId: dinner });
    expect(link.statusCode, link.body).toBeLessThan(300);
    await post(acct, "20000", "OWN ACCOUNT", transfer.id); // the household's own money moving

    const home = c.json<{ overview: { receivedMinor: string; totalSpentMinor: string; savedMinor: string } }>(
      await c.req("GET", "/api/home"),
    ).overview;
    expect(home.receivedMinor).toBe("150000");
    expect(home.totalSpentMinor).toBe("20000");
    expect(home.savedMinor).toBe("130000");

    const month = today.slice(0, 7);
    const dash = c
      .json<{ cashflow: { month: string; incomeMinor: string; expenseMinor: string; keptMinor: string }[] }>(
        await c.req("GET", "/api/reports/dashboard?months=3"),
      )
      .cashflow.find((r) => r.month === month);
    expect(dash).toMatchObject({ incomeMinor: "150000", expenseMinor: "20000", keptMinor: "130000" });

    const year = c
      .json<{ months: { month: string; incomeMinor: string; expenseMinor: string; keptMinor: string }[] }>(
        await c.req("GET", "/api/reports/fiscal-year"),
      )
      .months.find((r) => r.month === month);
    expect(year).toMatchObject({ incomeMinor: "150000", expenseMinor: "20000", keptMinor: "130000" });
  }, 60_000);
});
