import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;

beforeAll(async () => {
  ({ app, close } = await freshApp());
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "T",
    name: "A",
    email: "a@example.com",
    password: "correct-horse-battery",
  });
});
afterAll(async () => {
  await close();
});

/** The running totals kept by a trigger must always equal a fresh SUM over the transactions. */
async function assertTotalsMatch() {
  const { rows } = await app.pool.query<{
    account_id: string;
    stored: string;
    actual: string;
    n_stored: string;
    n_actual: string;
  }>(
    `SELECT a.id AS account_id,
            COALESCE(t.total_minor, 0)::text AS stored,
            COALESCE((SELECT sum(amount_minor) FROM transactions x WHERE x.account_id = a.id), 0)::text AS actual,
            COALESCE(t.tx_count, 0)::text AS n_stored,
            (SELECT count(*) FROM transactions x WHERE x.account_id = a.id)::text AS n_actual
       FROM accounts a LEFT JOIN account_totals t ON t.account_id = a.id`,
  );
  for (const r of rows) {
    expect(r.stored, `total for ${r.account_id}`).toBe(r.actual);
    expect(r.n_stored, `count for ${r.account_id}`).toBe(r.n_actual);
  }
}

describe("account totals trigger", () => {
  it("stays exact through inserts, edits, moves, bulk imports, transfers and deletes", async () => {
    const mk = async (name: string) =>
      c.json<{ account: { id: string } }>(
        await c.req("POST", "/api/accounts", {
          name,
          kind: "bank",
          currency: "INR",
          openingBalanceMinor: "5000",
          openingDate: "2026-01-01",
        }),
      ).account.id;
    const a1 = await mk("One");
    const a2 = await mk("Two");

    const ids: string[] = [];
    for (let i = 0; i < 20; i++) {
      const r = c.json<{ transaction: { id: string } }>(
        await c.req("POST", "/api/transactions", {
          accountId: a1,
          postedOn: "2026-02-01",
          amountMinor: String(-100 - i),
          payee: `p${i}`,
        }),
      );
      ids.push(r.transaction.id);
    }
    await assertTotalsMatch();

    await c.req("PATCH", `/api/transactions/${ids[0]}`, { amountMinor: "-99999" });
    await assertTotalsMatch();

    // move a transaction to another account directly (an import correction)
    await app.pool.query("UPDATE transactions SET account_id = $1 WHERE id = $2", [a2, ids[1]]);
    await assertTotalsMatch();

    await c.req("POST", "/api/import/commit", {
      accountId: a2,
      filename: "x.csv",
      rows: Array.from({ length: 300 }, (_, i) => ({
        date: "2026-03-01",
        description: `row ${i}`,
        reference: String(i),
        amountMinor: String(-(i + 1)),
      })),
    });
    await assertTotalsMatch();

    await c.req("POST", "/api/transactions/transfers", {
      fromAccountId: a1,
      toAccountId: a2,
      postedOn: "2026-03-02",
      amountMinor: "12345",
    });
    await assertTotalsMatch();

    await c.req("DELETE", `/api/transactions/${ids[2]}`);
    await assertTotalsMatch();

    const accounts = c.json<{ accounts: { id: string; balanceMinor: string; transactionCount: number }[] }>(
      await c.req("GET", "/api/accounts"),
    );
    const two = accounts.accounts.find((a) => a.id === a2);
    expect(two?.transactionCount).toBe(1 + 300 + 1);
  });
});
