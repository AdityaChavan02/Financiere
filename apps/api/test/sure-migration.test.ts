import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decimalToMinor, migrateFromSure } from "../src/sure-migration.js";
import { Client, freshApp } from "./helpers.js";

/** A miniature Sure database (same table/column names as the real one) in its own schema. */
const FAKE_SURE = `
DROP SCHEMA IF EXISTS sure_fake CASCADE;
CREATE SCHEMA sure_fake;
CREATE TABLE sure_fake.accounts (id uuid PRIMARY KEY, name text, accountable_type text, subtype text, classification text,
  currency text, balance numeric(19,4), institution_name text, disabled_at timestamp, created_at timestamp DEFAULT now());
CREATE TABLE sure_fake.categories (id uuid PRIMARY KEY, name text, color text, parent_id uuid, created_at timestamp DEFAULT now());
CREATE TABLE sure_fake.transactions (id uuid PRIMARY KEY, category_id uuid, kind text, transfer_id uuid);
CREATE TABLE sure_fake.entries (id uuid PRIMARY KEY, account_id uuid, amount numeric(19,4), currency text, date date, name text,
  notes text, entryable_id uuid, entryable_type text, created_at timestamp DEFAULT now());
CREATE TABLE sure_fake.transfers (id uuid PRIMARY KEY, inflow_transaction_id uuid, outflow_transaction_id uuid);
`;

let app: Awaited<ReturnType<typeof freshApp>>["app"];
let close: () => Promise<void>;

const A_BANK = "00000000-0000-0000-0000-0000000000a1";
const A_CARD = "00000000-0000-0000-0000-0000000000a2";
const CAT_FOOD = "00000000-0000-0000-0000-0000000000c1";
const CAT_SWIGGY = "00000000-0000-0000-0000-0000000000c2";
const CAT_SALARY = "00000000-0000-0000-0000-0000000000c3";

beforeAll(async () => {
  ({ app, close } = await freshApp());
  const c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "T",
    name: "A",
    email: "owner@example.com",
    password: "correct-horse-battery",
  });
  await app.pool.query(FAKE_SURE);
  const q = (sql: string, p: unknown[] = []) => app.pool.query(sql, p);
  await q(
    "INSERT INTO sure_fake.accounts (id,name,accountable_type,classification,currency,balance,institution_name) VALUES ($1,'Savings','Depository','asset','INR',1000.00,'HDFC')",
    [A_BANK],
  );
  await q(
    "INSERT INTO sure_fake.accounts (id,name,accountable_type,classification,currency,balance) VALUES ($1,'Card','CreditCard','liability','INR',250.50)",
    [A_CARD],
  );
  await q("INSERT INTO sure_fake.categories (id,name,color) VALUES ($1,'Food','#ff0000')", [CAT_FOOD]);
  await q("INSERT INTO sure_fake.categories (id,name,color) VALUES ($1,'Salary','#00aa00')", [CAT_SALARY]);
  await q("INSERT INTO sure_fake.categories (id,name,color,parent_id) VALUES ($1,'Swiggy','#ee0000',$2)", [
    CAT_SWIGGY,
    CAT_FOOD,
  ]);
  // [id, account, amount (Sure: out is positive), date, name, category, transfer?]
  const rows: [string, string, string, string, string, string | null][] = [
    ["00000000-0000-0000-0000-000000000101", A_BANK, "450.50", "2026-04-01", "Swiggy order", CAT_SWIGGY],
    ["00000000-0000-0000-0000-000000000102", A_BANK, "-5000.00", "2026-04-02", "Salary", CAT_SALARY],
    ["00000000-0000-0000-0000-000000000103", A_BANK, "199.999", "2026-04-03", "Odd precision", null],
    ["00000000-0000-0000-0000-000000000104", A_BANK, "300.00", "2026-04-04", "Card payment out", null],
    ["00000000-0000-0000-0000-000000000105", A_CARD, "-300.00", "2026-04-04", "Card payment in", null],
    ["00000000-0000-0000-0000-000000000106", A_CARD, "800.50", "2026-04-05", "Shopping", null],
  ];
  for (const [id, acct, amount, date, name, cat] of rows) {
    await q("INSERT INTO sure_fake.transactions (id, category_id, kind) VALUES ($1,$2,'standard')", [
      id,
      cat,
    ]);
    await q(
      "INSERT INTO sure_fake.entries (id, account_id, amount, currency, date, name, entryable_id, entryable_type) VALUES (gen_random_uuid(),$1,$2,'INR',$3,$4,$5,'Transaction')",
      [acct, amount, date, name, id],
    );
  }
  await q(
    "INSERT INTO sure_fake.transfers (id, inflow_transaction_id, outflow_transaction_id) VALUES (gen_random_uuid(), $1, $2)",
    ["00000000-0000-0000-0000-000000000105", "00000000-0000-0000-0000-000000000104"],
  );
});
afterAll(async () => {
  await close();
});

describe("decimalToMinor", () => {
  it.each([
    ["450.50", "INR", 45050n],
    ["-5000.00", "INR", -500000n],
    ["199.999", "INR", 20000n], // rounds half away from zero
    ["0.004", "INR", 0n],
    ["0.005", "INR", 1n],
    ["12", "JPY", 12n],
    ["12.5", "JPY", 13n],
  ])("%s %s -> %s", (v, cur, expected) => {
    expect(decimalToMinor(v, cur)).toBe(expected);
  });
});

describe("migrateFromSure", () => {
  const opts = () => ({
    target: app.pool,
    source: app.pool,
    sureSchema: "sure_fake",
    email: "owner@example.com",
  });

  it("dry run reports counts and writes nothing", async () => {
    const s = await migrateFromSure({ ...opts(), dryRun: true });
    expect(s.accounts.found).toBe(2);
    expect(s.transactions.found).toBe(6);
    const n = await app.pool.query("SELECT count(*) FROM accounts");
    expect(Number(n.rows[0].count)).toBe(0);
  });

  it("imports accounts, categories and transactions with exact balances and flipped signs", async () => {
    const s = await migrateFromSure(opts());
    expect(s.accounts.created).toBe(2);
    expect(s.categories.created).toBe(2); // "Salary" already exists in the starter set and is reused
    expect(s.transactions.created).toBe(6);
    expect(s.transactions.transfers).toBe(1);
    expect(s.balanceCheck).toEqual({ accounts: 2, mismatches: 0 });

    const bal = async (name: string) =>
      (
        await app.pool.query<{ b: string }>(
          "SELECT (a.opening_balance_minor + COALESCE(t.total_minor,0))::text AS b FROM accounts a LEFT JOIN account_totals t ON t.account_id=a.id WHERE a.name=$1",
          [name],
        )
      ).rows[0]?.b;
    expect(await bal("Savings")).toBe("100000"); // 1,000.00 asset
    expect(await bal("Card")).toBe("-25050"); // 250.50 owed -> negative

    const spend = await app.pool.query<{ amount_minor: string }>(
      "SELECT amount_minor::text FROM transactions WHERE payee = 'Swiggy order'",
    );
    expect(spend.rows[0]?.amount_minor).toBe("-45050");
    const odd = await app.pool.query<{ amount_minor: string }>(
      "SELECT amount_minor::text FROM transactions WHERE payee = 'Odd precision'",
    );
    expect(odd.rows[0]?.amount_minor).toBe("-20000");
  });

  it("keeps category hierarchy and links the transfer legs", async () => {
    const swiggy = await app.pool.query<{ parent: string | null }>(
      "SELECT p.name AS parent FROM categories c JOIN categories p ON p.id = c.parent_id WHERE c.name = 'Swiggy'",
    );
    expect(swiggy.rows[0]?.parent).toBe("Food");
    const legs = await app.pool.query<{ n: string; g: string }>(
      "SELECT count(*)::text AS n, count(DISTINCT transfer_group)::text AS g FROM transactions WHERE is_transfer",
    );
    expect(legs.rows[0]).toEqual({ n: "2", g: "1" });
  });

  it("is safe to run again: nothing is imported twice", async () => {
    const before = await app.pool.query("SELECT count(*) FROM transactions");
    const s = await migrateFromSure(opts());
    expect(s.transactions.created).toBe(0);
    expect(s.transactions.alreadyImported).toBe(6);
    expect(s.accounts.created).toBe(0);
    const after = await app.pool.query("SELECT count(*) FROM transactions");
    expect(after.rows[0].count).toBe(before.rows[0].count);
  });

  it("refuses an unknown household", async () => {
    await expect(migrateFromSure({ ...opts(), email: "nobody@example.com" })).rejects.toThrow(
      /No Financer user/,
    );
  });
});
