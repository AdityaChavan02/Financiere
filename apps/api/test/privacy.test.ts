import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createPool, migrate } from "../src/db.js";
import { Client } from "./helpers.js";

/** A household can leave: its records, files and traces go, another household is untouched, and a receipt remains. */
let app: FastifyInstance;
let pool: ReturnType<typeof createPool>;
let a: Client;
let b: Client;
let aHousehold = "";
let bHousehold = "";
const storage = mkdtempSync(join(tmpdir(), "financer-erasure-"));
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEgAF/QualzQAAAABJRU5ErkJggg==",
  "base64",
);

async function upload(client: Client, url: string, filename: string, buf: Buffer, type: string, fields = {}) {
  const boundary = "----erasure";
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields))
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
    ),
    buf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return app.inject({
    method: "POST",
    url,
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "x-financer-csrf": "1",
      cookie: client.cookie,
    },
    payload: Buffer.concat(parts),
  });
}

beforeAll(async () => {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
    RATE_LIMIT_PER_MINUTE: "1000000",
    REGISTRATION: "open",
    STORAGE_DIR: storage,
  } as NodeJS.ProcessEnv);
  pool = createPool(config.DATABASE_URL);
  await pool.query("DROP SCHEMA public CASCADE");
  await pool.query("CREATE SCHEMA public");
  await migrate(pool);
  app = await buildApp({ config, pool, llm: null, embedder: null });
  a = new Client(app);
  b = new Client(app);
  const reg = (c: Client, email: string, house: string, name: string) =>
    c.req("POST", "/api/auth/register", {
      householdName: house,
      name,
      email,
      password: "a long enough password 1",
      currency: "INR",
      acceptNotice: true,
    });
  expect((await reg(a, "asha@erasure.test", "Asha household", "Asha")).statusCode).toBe(201);
  expect((await reg(b, "ben@erasure.test", "Ben household", "Ben")).statusCode).toBe(201);
  aHousehold = a.json<{ household: { id: string } }>(await a.req("GET", "/api/auth/me")).household.id;
  bHousehold = b.json<{ household: { id: string } }>(await b.req("GET", "/api/auth/me")).household.id;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

const countFor = async (household: string) => {
  const t = await pool.query(
    `SELECT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND c.column_name = 'household_id' AND t.table_type = 'BASE TABLE'
        AND c.table_name <> 'erasure_receipts'`,
  );
  const out: Record<string, number> = {};
  for (const r of t.rows) {
    const n = await pool.query(`SELECT count(*)::int AS n FROM "${r.table_name}" WHERE household_id = $1`, [
      household,
    ]);
    out[r.table_name as string] = n.rows[0].n as number;
  }
  return out;
};

describe("consent", () => {
  it("refuses an account that does not accept the notice, and records what was accepted and which version", async () => {
    const no = await new Client(app).req("POST", "/api/auth/register", {
      householdName: "X",
      name: "X",
      email: "x@erasure.test",
      password: "a long enough password 1",
    });
    expect(no.statusCode).toBe(400);
    const p = a.json<{
      noticeVersion: string;
      consents: { kind: string; version: string; granted: boolean }[];
    }>(await a.req("GET", "/api/privacy"));
    expect(p.consents.map((c) => c.kind).sort()).toEqual(["privacy", "terms"]);
    expect(p.consents.every((c) => c.granted && c.version === p.noticeVersion)).toBe(true);
  });

  it("keeps the language model off until the household agrees, then on, then off again", async () => {
    const get = async () =>
      a.json<{ assistant: { modelEnabled: boolean; sends: string[] } }>(await a.req("GET", "/api/privacy"));
    expect((await get()).assistant.modelEnabled).toBe(false);
    expect((await get()).assistant.sends.length).toBeGreaterThan(1);
    await a.req("POST", "/api/privacy/consent", { kind: "assistant_model", granted: true });
    expect((await get()).assistant.modelEnabled).toBe(true);
    await a.req("POST", "/api/privacy/consent", { kind: "assistant_model", granted: false });
    expect((await get()).assistant.modelEnabled).toBe(false);
  });
});

describe("erasing a household", () => {
  let docId = "";
  let attId = "";
  let before: Record<string, number> = {};
  let bBefore: Record<string, number> = {};

  it("builds a household with records, files and activity", async () => {
    const acc = a.json<{ account: { id: string } }>(
      await a.req("POST", "/api/accounts", {
        name: "Asha bank",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "100000",
        openingDate: "2026-01-01",
      }),
    ).account.id;
    const t = a.json<{ transaction: { id: string } }>(
      await a.req("POST", "/api/transactions", {
        accountId: acc,
        postedOn: "2026-02-01",
        amountMinor: "-5000",
        payee: "Asha secret shop",
        memo: "",
      }),
    ).transaction.id;
    await a.req("POST", "/api/goals", {
      name: "Asha goal",
      targetMinor: "100000",
      accounts: [{ accountId: acc }],
    });
    await a.req("POST", "/api/people", { name: "Asha family member", relationship: "spouse" });
    await a.req("POST", "/api/ledger/properties", { name: "Asha flat", kind: "home", valueMinor: "100" });
    await a.req("POST", "/api/boards", { name: "Asha board" });
    await a.req("POST", "/api/agent/messages", { message: "What is my net worth?" });
    const att = await upload(a, `/api/transactions/${t}/attachments`, "bill.png", PNG, "image/png");
    expect(att.statusCode).toBe(201);
    attId = JSON.parse(att.body).id as string;
    const doc = await upload(
      a,
      "/api/documents",
      "x.pdf",
      Buffer.from("%PDF-1.4 secret asha"),
      "application/pdf",
      {
        title: "Asha policy",
        docType: "insurance",
      },
    );
    expect(doc.statusCode).toBe(201);
    docId = JSON.parse(doc.body).id as string;
    expect(existsSync(join(storage, aHousehold))).toBe(true);
    expect(readdirSync(join(storage, aHousehold)).length).toBeGreaterThanOrEqual(2);

    // B has data of its own
    const bAcc = b.json<{ account: { id: string } }>(
      await b.req("POST", "/api/accounts", {
        name: "Ben bank",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "7000",
        openingDate: "2026-01-01",
      }),
    ).account.id;
    await b.req("POST", "/api/transactions", {
      accountId: bAcc,
      postedOn: "2026-02-02",
      amountMinor: "-100",
      payee: "Ben shop",
      memo: "",
    });
    before = await countFor(aHousehold);
    bBefore = await countFor(bHousehold);
    expect(before.transactions).toBeGreaterThan(0);
    expect(before.audit_events ?? 0).toBeGreaterThanOrEqual(0);
    void docId;
    void attId;
  });

  it("refuses without the right password, the typed confirmation, or the owner role", async () => {
    const wrong = await a.req("DELETE", "/api/privacy/household", {
      password: "not the password",
      confirm: "delete Asha household",
    });
    expect(wrong.statusCode).toBe(401);
    const typo = await a.req("DELETE", "/api/privacy/household", {
      password: "a long enough password 1",
      confirm: "delete my household",
    });
    expect(typo.statusCode).toBe(400);

    const inv = await a.req("POST", "/api/members/invitations", { email: "m@erasure.test", role: "admin" });
    const token = a.json<{ path: string }>(inv).path.split("token=")[1] as string;
    const admin = new Client(app);
    await admin.req("POST", "/api/auth/accept-invitation", {
      token,
      name: "Admin",
      password: "another long password 1",
    });
    const asAdmin = await admin.req("DELETE", "/api/privacy/household", {
      password: "another long password 1",
      confirm: "delete Asha household",
    });
    expect(asAdmin.statusCode).toBe(403);
    // nothing happened
    expect((await countFor(aHousehold)).transactions).toBe(before.transactions);
  });

  it("removes every record, file and trace, and leaves only a receipt without names", async () => {
    const res = await a.req("DELETE", "/api/privacy/household", {
      password: "a long enough password 1",
      confirm: "Delete Asha Household",
    });
    expect(res.statusCode).toBe(200);
    const body = a.json<{
      erased: boolean;
      receipt: { fingerprint: string; rowsRemoved: Record<string, number>; filesRemoved: number };
    }>(res);
    expect(body.erased).toBe(true);
    expect(body.receipt.filesRemoved).toBe(2);
    expect(body.receipt.rowsRemoved.transactions).toBe(before.transactions);
    const text = JSON.stringify(body.receipt);
    expect(text).not.toMatch(/Asha|asha@|secret/i);
    expect(text).not.toContain(aHousehold);

    // no row in any table that carries a household id
    const after = await countFor(aHousehold);
    expect(Object.values(after).every((n) => n === 0)).toBe(true);
    // no person, no session, no audit row for them
    expect((await pool.query("SELECT 1 FROM users WHERE lower(email) = 'asha@erasure.test'")).rowCount).toBe(
      0,
    );
    expect(
      (
        await pool.query(
          "SELECT 1 FROM audit_events WHERE detail::text ILIKE '%asha%' OR household_id = $1",
          [aHousehold],
        )
      ).rowCount,
    ).toBe(0);
    // the files are gone from disk
    const left = existsSync(join(storage, aHousehold)) ? readdirSync(join(storage, aHousehold)) : [];
    expect(left).toEqual([]);
    // the sign-in no longer works, and the session is dead
    expect((await a.req("GET", "/api/auth/me")).statusCode).toBe(401);
    const login = await new Client(app).req("POST", "/api/auth/login", {
      email: "asha@erasure.test",
      password: "a long enough password 1",
    });
    expect(login.statusCode).toBe(401);
  });

  it("leaves another household exactly as it was", async () => {
    expect(await countFor(bHousehold)).toEqual(bBefore);
    const me = b.json<{ user: { email: string } }>(await b.req("GET", "/api/auth/me"));
    expect(me.user.email).toBe("ben@erasure.test");
    const tx = b.json<{ transactions: { payee: string }[] }>(await b.req("GET", "/api/transactions"));
    expect(tx.transactions.some((x) => x.payee === "Ben shop")).toBe(true);
  });

  it("keeps the audit log append-only for everyone else", async () => {
    await expect(
      pool.query("DELETE FROM audit_events WHERE household_id = $1", [bHousehold]),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool.query("UPDATE audit_events SET action = 'x' WHERE household_id = $1", [bHousehold]),
    ).rejects.toThrow(/append-only/);
  });
});

describe("coming back", () => {
  it("restores an exported household into an install that already has others, and refuses a clash", async () => {
    // Ben makes a sealed backup, leaves, and restores into the same install
    const bk = await b.req("POST", "/api/export/backup", { passphrase: "a backup passphrase 1" });
    expect(bk.statusCode).toBe(200);
    const sealed = Buffer.from(bk.rawPayload);
    const erase = await b.req("DELETE", "/api/privacy/household", {
      password: "a long enough password 1",
      confirm: "delete Ben household",
    });
    expect(erase.statusCode).toBe(200);
    const boundary = "----restore";
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="passphrase"\r\n\r\na backup passphrase 1\r\n`,
      ),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="b.fncrbak"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      sealed,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const send = () =>
      app.inject({
        method: "POST",
        url: "/api/restore",
        headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-financer-csrf": "1" },
        payload: body,
      });
    const back = await send();
    expect(back.statusCode).toBe(201);
    const login = new Client(app);
    const ok = await login.req("POST", "/api/auth/login", {
      email: "ben@erasure.test",
      password: "a long enough password 1",
    });
    expect(ok.statusCode).toBe(200);
    const tx = login.json<{ transactions: { payee: string }[] }>(await login.req("GET", "/api/transactions"));
    expect(tx.transactions.some((x) => x.payee === "Ben shop")).toBe(true);
    // restoring the same household again is refused, not merged
    expect((await send()).statusCode).toBe(400);
  });
});
