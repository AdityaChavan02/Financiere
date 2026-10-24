import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * A household with years of history must open as fast as one with a month. The screens that read the whole history
 * (home, insights, categories, search) once took 1.5 s on 60,000 transactions because a per-row visibility function
 * ran for every one of them, and a date range hid behind a shared CTE so the date index was never used.
 *
 * The budgets below sit far above what these take now (tens of milliseconds) and far below the old cost, so a
 * regression fails loudly without making the test depend on the speed of the machine.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
const ROWS = 40_000;

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t0 = performance.now();
  const value = await fn();
  return { ms: performance.now() - t0, value };
}

// These budgets are calibrated for the real Postgres server, and 40,000 rows of setup alone can outrun the
// hook timeout on PGlite's embedded WASM engine (the desktop app never carries a household this large on
// its own single connection) — skip the whole thing under the desktop test backend rather than inflate
// timeouts for a server performance test that was never about the desktop engine.
describe.skipIf(process.env.TEST_DB === "pglite")("a long history opens as fast as a short one", () => {
  beforeAll(async () => {
    const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
    app = f.app;
    close = f.close;
    c = new Client(app);
    await c.req("POST", "/api/auth/register", {
      householdName: "Long History",
      name: "Owner",
      email: "scale@example.com",
      password: "a long scale password",
      currency: "INR",
    });
    const acc = await c.req("POST", "/api/accounts", {
      name: "Main",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2015-01-01",
    });
    const accountId = c.json<{ account: { id: string } }>(acc).account.id;
    const cats = c.json<{ categories: { id: string; name: string }[] }>(await c.req("GET", "/api/categories"));
    const categoryId = (cats.categories.find((x) => x.name === "Groceries") as { id: string }).id;

    // years of history, straight into the table (the API's own writes are tested elsewhere)
    const { rows } = await app.pool.query<{ household_id: string }>(
      "SELECT household_id FROM accounts WHERE id = $1",
      [accountId],
    );
    // a dedicated connection with no statement timeout: loading 40,000 rows through the indexes takes a while on a busy machine
    const loader = await app.pool.connect();
    try {
      await loader.query("SET statement_timeout = 0");
      await loader.query(
        `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, category_id)
         SELECT $1, $2, current_date - (g % 2400), -((g % 900) + 100)::bigint, 'P' || substr(md5((g % 400)::text), 1, 10), 'memo ' || substr(md5(g::text), 1, 12), $3
           FROM generate_series(1, $4) g`,
        [rows[0]?.household_id, accountId, categoryId, ROWS],
      );
    } finally {
      loader.release();
    }
    await app.pool.query("ANALYZE transactions");
  });

  afterAll(async () => {
    await close();
  });

  it("home answers within its budget", async () => {
    await c.req("GET", "/api/home"); // first call warms the connection and plan cache
    const { ms, value } = await timed(() => c.req("GET", "/api/home"));
    expect(value.statusCode).toBe(200);
    expect(ms).toBeLessThan(400);
  });

  it("insights answer within their budget", async () => {
    await c.req("GET", "/api/insights");
    const { ms, value } = await timed(() => c.req("GET", "/api/insights"));
    expect(value.statusCode).toBe(200);
    expect(ms).toBeLessThan(400);
  });

  it("the categories list, with its counts, answers within its budget and counts every transaction", async () => {
    await c.req("GET", "/api/categories");
    const { ms, value } = await timed(() => c.req("GET", "/api/categories"));
    expect(value.statusCode).toBe(200);
    expect(ms).toBeLessThan(200);
    const groceries = c
      .json<{ categories: { name: string; transactionCount: number }[] }>(value)
      .categories.find((x) => x.name === "Groceries");
    expect(groceries?.transactionCount).toBe(ROWS);
  });

  it("search as you type answers within its budget", async () => {
    // payee names are varied like real ones, so the text index can narrow the search
    const payee = `P${createHash("md5").update("123").digest("hex").slice(0, 10)}`;
    await c.req("GET", `/api/search?q=${payee}`);
    const { ms, value } = await timed(() => c.req("GET", `/api/search?q=${payee}`));
    expect(value.statusCode).toBe(200);
    expect(ms).toBeLessThan(80);
  });
});
