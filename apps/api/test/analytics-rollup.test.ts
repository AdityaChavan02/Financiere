import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refreshAnalyticsRollup } from "../src/flow-sql.js";
import { Client, freshApp } from "./helpers.js";

/**
 * The stored rollup that home and insights read (migration 044) must equal the live analytics view after any history
 * of writes. A seeded random history is written straight into the tables, which is where every API write lands, so the
 * triggers see the same changes; after each batch the rollup is refreshed and compared with the view, both ways.
 * Any line the view has that the rollup does not, or the other way round, fails the test.
 */
let app: FastifyInstance;
let close: () => Promise<void>;

/** A small seeded generator, so a failing history can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MISMATCHES = `
  WITH live AS (
    SELECT l.household_id, l.account_id, l.posted_on, l.category_id, t.kind, sum(l.amount_minor)::bigint AS amount_minor,
           (l.amount_minor > 0) AS credit
      FROM analytics_lines l JOIN transactions t ON t.id = l.transaction_id
     WHERE l.household_id = $1
     GROUP BY l.household_id, l.account_id, l.posted_on, l.category_id, t.kind, (l.amount_minor > 0)
  ), stored AS (
    SELECT household_id, account_id, posted_on, category_id, kind, amount_minor, (amount_minor > 0) AS credit
      FROM analytics_rollup WHERE household_id = $1
  )
  SELECT 'in view only' AS side, * FROM (SELECT * FROM live EXCEPT SELECT * FROM stored) a
  UNION ALL
  SELECT 'in rollup only', * FROM (SELECT * FROM stored EXCEPT SELECT * FROM live) b`;

describe("the analytics rollup equals the live view after any history of writes", () => {
  beforeAll(async () => {
    const f = await freshApp();
    app = f.app;
    close = f.close;
  });

  afterAll(async () => {
    await close();
  });

  it("stays equal across random inserts, edits, deletes, splits, refund links, settings and exchange rates", async () => {
    const c = new Client(app);
    await c.req("POST", "/api/auth/register", {
      householdName: "Rollup Check",
      name: "Owner",
      email: "rollup@example.com",
      password: "a rollup test password",
      currency: "INR",
    });
    await c.req("POST", "/api/accounts", {
      name: "Current",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "0",
      openingDate: "2015-01-01",
    });
    await c.req("POST", "/api/accounts", {
      name: "Dollar",
      kind: "bank",
      currency: "USD",
      openingBalanceMinor: "0",
      openingDate: "2015-01-01",
    });
    const { rows: hh } = await app.pool.query<{ id: string }>("SELECT id FROM households LIMIT 1");
    const household = (hh[0] as { id: string }).id;
    const { rows: accts } = await app.pool.query<{ id: string }>(
      "SELECT id FROM accounts WHERE household_id = $1 ORDER BY name",
      [household],
    );
    const accounts = accts.map((r) => r.id);
    const { rows: cats } = await app.pool.query<{ id: string }>(
      "SELECT id FROM categories WHERE household_id = $1 ORDER BY id LIMIT 8",
      [household],
    );
    const categories = [...cats.map((r) => r.id), null];

    const rand = rng(20261030);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    const aDay = () => new Date(Date.now() - between(0, 1000) * 86_400_000).toISOString().slice(0, 10);
    const KINDS = ["standard", "standard", "standard", "one_time", "cc_payment", "loan_payment", "investment_contribution", "reconciliation"];

    type Tx = { id: string; amount_minor: string; is_split: boolean };
    const allTx = async (): Promise<Tx[]> =>
      (
        await app.pool.query<Tx>(
          "SELECT id, amount_minor::text, is_split FROM transactions WHERE household_id = $1 ORDER BY id",
          [household],
        )
      ).rows;

    const step = async (): Promise<void> => {
      const roll = rand();
      if (roll < 0.3) {
        await app.pool.query(
          `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, category_id, kind, is_transfer, excluded)
           VALUES ($1, $2, $3, $4, 'Payee', '', $5, $6, $7, $8)`,
          [
            household,
            pick(accounts),
            aDay(),
            (rand() < 0.6 ? -1 : 1) * between(1, 300_000),
            pick(categories),
            pick(KINDS),
            rand() < 0.15,
            rand() < 0.1,
          ],
        );
        return;
      }
      const txs = await allTx();
      if (txs.length === 0) return;
      const tx = pick(txs);
      if (roll < 0.42) {
        if (tx.is_split) return; // a split's parts must keep adding up to the whole, so the amount stays
        await app.pool.query(
          "UPDATE transactions SET posted_on = $2, amount_minor = $3, category_id = $4, kind = $5 WHERE id = $1",
          [tx.id, aDay(), (rand() < 0.5 ? -1 : 1) * between(1, 300_000), pick(categories), pick(KINDS)],
        );
      } else if (roll < 0.5) {
        await app.pool.query("UPDATE transactions SET excluded = NOT excluded, is_transfer = NOT is_transfer WHERE id = $1", [
          tx.id,
        ]);
      } else if (roll < 0.55) {
        await app.pool.query("DELETE FROM transactions WHERE id = $1", [tx.id]);
      } else if (roll < 0.62) {
        // split one purchase into two parts that add up to it, inside one transaction as the app does it
        const amount = Number(tx.amount_minor);
        if (tx.is_split || Math.abs(amount) < 2) return;
        const first = Math.trunc(amount / 2);
        const client = await app.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query(
            "INSERT INTO transaction_splits (transaction_id, amount_minor, category_id) VALUES ($1, $2, $3), ($1, $4, $5)",
            [tx.id, first, pick(categories), amount - first, pick(categories)],
          );
          await client.query("UPDATE transactions SET is_split = true WHERE id = $1", [tx.id]);
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      } else if (roll < 0.72) {
        // a refund (positive) against a purchase (negative), in the same or another month
        const refund = pick(txs);
        const original = pick(txs);
        if (refund.id === original.id || Number(refund.amount_minor) <= 0 || Number(original.amount_minor) >= 0) return;
        const amount = Math.min(Number(refund.amount_minor), -Number(original.amount_minor));
        await app.pool.query(
          `INSERT INTO refund_links (household_id, refund_tx_id, original_tx_id, amount_minor, state)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [household, refund.id, original.id, amount, pick(["confirmed", "confirmed", "suggested", "rejected"])],
        );
      } else if (roll < 0.78) {
        const { rows } = await app.pool.query<{ id: string }>("SELECT id FROM refund_links WHERE household_id = $1", [household]);
        if (rows.length === 0) return;
        const link = pick(rows);
        if (rand() < 0.5) {
          await app.pool.query("UPDATE refund_links SET state = $2 WHERE id = $1", [
            link.id,
            pick(["confirmed", "suggested", "rejected"]),
          ]);
        } else {
          await app.pool.query("DELETE FROM refund_links WHERE id = $1", [link.id]);
        }
      } else if (roll < 0.83) {
        await app.pool.query(
          `INSERT INTO household_settings (household_id, settings)
           VALUES ($1, jsonb_build_object('refundAttribution', $2::text, 'fxLookbackDays', $3::int))
           ON CONFLICT (household_id) DO UPDATE SET settings = household_settings.settings || EXCLUDED.settings`,
          [household, pick(["original", "received"]), pick([5, 30, 60])],
        );
      } else {
        await app.pool.query(
          `INSERT INTO exchange_rates (household_id, from_currency, to_currency, rate_date, rate, source)
           VALUES ($1, 'USD', 'INR', $2, $3, 'manual')
           ON CONFLICT (household_id, from_currency, to_currency, rate_date) DO UPDATE SET rate = EXCLUDED.rate`,
          [household, aDay(), (80 + rand() * 10).toFixed(4)],
        );
      }
    };

    // checked after every single write, so a write that leaves a stale month behind is caught at once
    let staleSteps = 0;
    let linesSeen = 0;
    for (let i = 0; i < 500; i++) {
      await step();
      if ((await app.pool.query(MISMATCHES, [household])).rows.length > 0) staleSteps++;

      await refreshAnalyticsRollup(app.pool, household);
      const diff = await app.pool.query(MISMATCHES, [household]);
      expect(diff.rows, `after write ${i + 1}`).toEqual([]);
      const dirty = await app.pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM analytics_dirty WHERE household_id = $1",
        [household],
      );
      expect(dirty.rows[0]?.n).toBe(0);
      const lines = await app.pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM analytics_lines WHERE household_id = $1",
        [household],
      );
      linesSeen = Math.max(linesSeen, lines.rows[0]?.n ?? 0);
    }
    // the comparison must be able to fail (the rollup did fall behind on writes) and the history must be real
    expect(staleSteps).toBeGreaterThan(0);
    expect(linesSeen).toBeGreaterThan(50);
  }, 120_000);
});

describe("rebuilding the rollup (E2.1)", () => {
  it("refills a damaged rollup so it equals the live view again", async () => {
    const f = await freshApp();
    try {
      const c = new Client(f.app);
      const reg = await c.req("POST", "/api/auth/register", { householdName: "Rebuild", name: "Owner", email: "rebuild@example.com", password: "a long test password", currency: "INR" });
      expect(reg.statusCode).toBe(201);
      const hh = (await f.app.pool.query("SELECT id FROM households LIMIT 1")).rows[0]?.id as string;
      const acct = c.json<{ account: { id: string } }>(
        await c.req("POST", "/api/accounts", { name: "Main", kind: "bank", currency: "INR", openingBalanceMinor: "0", openingDate: "2026-01-01" }),
      ).account.id;
      for (const [d, amt] of [["2026-10-01", -45000], ["2026-10-02", -12000], ["2026-10-03", 500000]] as const) {
        await f.app.pool.query("INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee) VALUES ($1,$2,$3,$4,'x')", [hh, acct, d, amt]);
      }
      await refreshAnalyticsRollup(f.app.pool, hh);
      expect((await f.app.pool.query(MISMATCHES, [hh])).rowCount).toBe(0);
      // damage it the way a bug or a restore could: drop some lines and change another
      await f.app.pool.query("DELETE FROM analytics_rollup WHERE household_id = $1 AND amount_minor < 0", [hh]);
      await f.app.pool.query("UPDATE analytics_rollup SET amount_minor = amount_minor + 7 WHERE household_id = $1", [hh]);
      expect((await f.app.pool.query(MISMATCHES, [hh])).rowCount).toBeGreaterThan(0);
      const r = await c.req("POST", "/api/analytics/rebuild", {});
      expect(r.statusCode).toBe(200);
      expect((await f.app.pool.query(MISMATCHES, [hh])).rowCount).toBe(0);
    } finally {
      await f.close();
    }
  });
});
