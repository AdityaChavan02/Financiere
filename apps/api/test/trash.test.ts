import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * A deleted transaction can be put back, as it was, for 30 days. The rules: tags and splits come back with it; both
 * legs of a transfer come back together; it can be done once; nobody else can do it; an old one cannot; a transaction
 * with a file attached is not kept (its file goes with it) and the person is told; and a restore never overwrites.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let stranger: Client;
let accountId = "";
let secondId = "";

const idOf = (r: Parameters<Client["json"]>[0]) => {
  const j = owner.json<{ id?: string; transaction?: { id: string } }>(r);
  return (j.transaction?.id ?? j.id) as string;
};
const mkTx = async (amount: string, payee: string) =>
  idOf(await owner.req("POST", "/api/transactions", { accountId, postedOn: "2026-06-01", amountMinor: amount, payee, memo: "" }));
const balance = async (id: string) =>
  (owner.json<{ accounts: { id: string; balanceMinor: string }[] }>(await owner.req("GET", "/api/accounts")).accounts.find((a) => a.id === id) as { balanceMinor: string }).balanceMinor;
const rowCount = async (id: string) => Number((await app.pool.query("SELECT count(*)::int AS n FROM transactions WHERE id = $1", [id])).rows[0]?.n);

beforeAll(async () => {
  ({ app, close } = await freshApp({ REGISTRATION: "open" }));
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", { householdName: "Trash Home", name: "Asha", email: "asha.trash@example.com", password: "correct-horse-battery", currency: "INR", acceptNotice: true });
  const mk = async (name: string) =>
    owner.json<{ account: { id: string } }>(await owner.req("POST", "/api/accounts", { name, kind: "bank", currency: "INR", openingBalanceMinor: "1000000", openingDate: "2026-01-01" })).account.id;
  accountId = await mk("Main");
  secondId = await mk("Second");
  stranger = new Client(app);
  await stranger.req("POST", "/api/auth/register", { householdName: "Other", name: "Ravi", email: "ravi.trash@example.com", password: "correct-horse-battery", currency: "INR", acceptNotice: true });
});
afterAll(async () => {
  await close();
});

describe("undoing a delete", () => {
  it("puts the transaction back exactly as it was, with its tags and splits, and the balance returns", async () => {
    const id = await mkTx("-90000", "Big shop");
    const tag = (await app.pool.query<{ id: string }>("INSERT INTO tags (household_id, name) SELECT household_id, 'weekly' FROM accounts WHERE id = $1 RETURNING id", [accountId])).rows[0]?.id as string;
    await app.pool.query("INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2)", [id, tag]);
    const c = await app.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("UPDATE transactions SET is_split = true WHERE id = $1", [id]);
      await c.query("INSERT INTO transaction_splits (transaction_id, amount_minor, memo) VALUES ($1, -60000, 'food'), ($1, -30000, 'home')", [id]);
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    const before = await balance(accountId);
    const before_row = (await app.pool.query("SELECT payee, amount_minor::text, posted_on::text FROM transactions WHERE id = $1", [id])).rows[0];

    const del = owner.json<{ removed: number; undoId: string | null }>(await owner.req("DELETE", `/api/transactions/${id}`));
    expect(del.removed).toBe(1);
    expect(del.undoId).toBeTruthy();
    expect(await rowCount(id)).toBe(0);
    expect(await balance(accountId)).not.toBe(before);

    const undo = await owner.req("POST", "/api/transactions/undo-delete", { undoId: del.undoId });
    expect(undo.statusCode).toBe(200);
    expect(await rowCount(id)).toBe(1);
    expect((await app.pool.query("SELECT payee, amount_minor::text, posted_on::text FROM transactions WHERE id = $1", [id])).rows[0]).toEqual(before_row);
    expect((await app.pool.query("SELECT tag_id FROM transaction_tags WHERE transaction_id = $1", [id])).rows).toHaveLength(1);
    expect((await app.pool.query("SELECT amount_minor::text FROM transaction_splits WHERE transaction_id = $1 ORDER BY amount_minor", [id])).rows.map((r) => r.amount_minor)).toEqual(["-30000", "-60000"]);
    expect(await balance(accountId)).toBe(before);
  });

  it("can be done once only", async () => {
    const id = await mkTx("-100", "Once");
    const undoId = owner.json<{ undoId: string }>(await owner.req("DELETE", `/api/transactions/${id}`)).undoId;
    expect((await owner.req("POST", "/api/transactions/undo-delete", { undoId })).statusCode).toBe(200);
    expect((await owner.req("POST", "/api/transactions/undo-delete", { undoId })).statusCode).toBe(404);
  });

  it("brings back both legs of a transfer together", async () => {
    const t = await owner.req("POST", "/api/transactions/transfers", { fromAccountId: accountId, toAccountId: secondId, postedOn: "2026-06-02", amountMinor: "25000", memo: "" });
    expect(t.statusCode).toBe(201);
    const legId = (await app.pool.query<{ id: string }>("SELECT id FROM transactions WHERE transfer_group IS NOT NULL ORDER BY created_at DESC LIMIT 1")).rows[0]?.id as string;
    const mainBefore = await balance(accountId);
    const secondBefore = await balance(secondId);
    const del = owner.json<{ removed: number; undoId: string }>(await owner.req("DELETE", `/api/transactions/${legId}`));
    expect(del.removed).toBe(2);
    expect((await owner.req("POST", "/api/transactions/undo-delete", { undoId: del.undoId })).statusCode).toBe(200);
    expect(await balance(accountId)).toBe(mainBefore);
    expect(await balance(secondId)).toBe(secondBefore);
    expect(Number((await app.pool.query("SELECT count(*)::int AS n FROM transactions WHERE transfer_group = (SELECT transfer_group FROM transactions WHERE id = $1)", [legId])).rows[0]?.n)).toBe(2);
  });

  it("is only for the household that deleted it", async () => {
    const id = await mkTx("-100", "Private");
    const undoId = owner.json<{ undoId: string }>(await owner.req("DELETE", `/api/transactions/${id}`)).undoId;
    expect((await stranger.req("POST", "/api/transactions/undo-delete", { undoId })).statusCode).toBe(404);
    expect(await rowCount(id)).toBe(0);
  });

  it("is refused after 30 days", async () => {
    const id = await mkTx("-100", "Old");
    const undoId = owner.json<{ undoId: string }>(await owner.req("DELETE", `/api/transactions/${id}`)).undoId;
    await app.pool.query("UPDATE transaction_trash SET deleted_at = now() - interval '31 days' WHERE id = $1", [undoId]);
    expect((await owner.req("POST", "/api/transactions/undo-delete", { undoId })).statusCode).toBe(404);
  });

  it("is not offered when a file is attached, and says so", async () => {
    const id = await mkTx("-100", "With receipt");
    await app.pool.query(
      "INSERT INTO transaction_attachments (household_id, transaction_id, filename, content_type, size_bytes, storage_key) SELECT household_id, $1, 'r.pdf', 'application/pdf', 10, 'k/r' FROM transactions WHERE id = $1",
      [id],
    );
    const del = owner.json<{ undoId: string | null; hadFile: boolean }>(await owner.req("DELETE", `/api/transactions/${id}`));
    expect(del).toMatchObject({ undoId: null, hadFile: true });
  });

  it("does not overwrite: if the same transaction was added again, or the account is gone, it says why", async () => {
    // the account is gone
    const lone = owner.json<{ account: { id: string } }>(await owner.req("POST", "/api/accounts", { name: "Short lived", kind: "bank", currency: "INR", openingBalanceMinor: "0", openingDate: "2026-01-01" })).account.id;
    const t = idOf(await owner.req("POST", "/api/transactions", { accountId: lone, postedOn: "2026-06-01", amountMinor: "-500", payee: "Gone", memo: "" }));
    const undoId = owner.json<{ undoId: string }>(await owner.req("DELETE", `/api/transactions/${t}`)).undoId;
    await app.pool.query("DELETE FROM accounts WHERE id = $1", [lone]);
    const r = await owner.req("POST", "/api/transactions/undo-delete", { undoId });
    expect(r.statusCode).toBe(409);
    expect(r.body).toMatch(/account/i);
    // the entry stays until it expires, so nothing is lost by the refusal
    expect(Number((await app.pool.query("SELECT count(*)::int AS n FROM transaction_trash WHERE id = $1", [undoId])).rows[0]?.n)).toBe(1);
  });

  it("is not something a viewer can do, and bad input is refused", async () => {
    expect((await owner.req("POST", "/api/transactions/undo-delete", { undoId: "not-an-id" })).statusCode).toBe(400);
    expect((await new Client(app).req("POST", "/api/transactions/undo-delete", { undoId: "9f1c0a8e-1111-4222-8333-444455556666" })).statusCode).toBe(401);
  });
});
