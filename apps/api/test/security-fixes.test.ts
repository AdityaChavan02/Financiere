import type { FastifyInstance } from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { openBackup, sealBackup } from "../src/backup-service.js";
import { Client, freshApp } from "./helpers.js";

/**
 * Two holes found in the 2026-10-19 audit, kept shut:
 *  - a restore into an install that already has people may not link to anything outside the backup
 *  - wrong passwords are limited per account, so changing address does not buy more guesses
 */
let close: (() => Promise<void>) | undefined;
afterAll(async () => close?.());

function form(fields: Record<string, string>, file: { name: string; data: Buffer }) {
  const boundary = "----fncrsec";
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields))
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    file.data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return {
    body: Buffer.concat(parts),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-financer-csrf": "1" },
  };
}

async function household(c: Client, name: string, email: string) {
  const reg = await c.req("POST", "/api/auth/register", {
    householdName: name,
    name,
    email,
    password: "correct-horse-battery",
    acceptNotice: true,
  });
  expect(reg.statusCode).toBe(201);
  const acct = await c.req("POST", "/api/accounts", {
    name: `${name} savings`,
    kind: "bank",
    currency: "INR",
    openingBalanceMinor: "100000",
    openingDate: "2026-01-01",
  });
  expect(acct.statusCode).toBe(201);
  return c.json<{ account: { id: string } }>(acct).account.id;
}

describe("restore into an open install", () => {
  it("refuses a backup that links to another household, and still takes a clean one", async () => {
    const passphrase = "a long passphrase 123";
    // the attacker's own, genuine backup
    let app: FastifyInstance;
    ({ app, close } = await freshApp({ REGISTRATION: "open" }));
    const bob = new Client(app);
    await household(bob, "Bob", "bob@example.com");
    const bobUser = bob.json<{ user: { id: string } }>(await bob.req("GET", "/api/auth/me")).user.id;
    const exported = await bob.req("POST", "/api/export/backup", { passphrase, includeFiles: false });
    expect(exported.statusCode).toBe(200);
    const clean = exported.rawPayload;
    await close();

    // a different install, where the victim lives
    ({ app, close } = await freshApp({ REGISTRATION: "open" }));
    const asha = new Client(app);
    const victimAccount = await household(asha, "Asha", "asha@example.com");

    // the forged backup shares the victim's account with the attacker
    const payload = await openBackup(clean, passphrase);
    payload.tables.account_shares = [
      {
        account_id: victimAccount,
        user_id: bobUser,
        permission: "edit",
        created_at: new Date().toISOString(),
      },
    ];
    const forged = await sealBackup(payload, passphrase);
    const send = (data: Buffer) => {
      const f = form({ passphrase }, { name: "b.fncrbak", data });
      return app.inject({ method: "POST", url: "/api/restore", headers: f.headers, payload: f.body });
    };

    const refused = await send(forged);
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain("account_shares");
    const shares = await app.pool.query("SELECT 1 FROM account_shares WHERE account_id = $1", [
      victimAccount,
    ]);
    expect(shares.rowCount).toBe(0);
    expect((await app.pool.query("SELECT 1 FROM users WHERE email = 'bob@example.com'")).rowCount).toBe(0);

    // the honest backup still restores beside the existing household
    const ok = await send(clean);
    expect(ok.statusCode).toBe(201);
  });
});

describe("sign-in limit per account", () => {
  it("stops guessing after the limit even when every attempt claims a different address", async () => {
    let app: FastifyInstance;
    // the per-client limit is lifted so only the per-account one is under test
    ({ app, close } = await freshApp({
      LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
      LOGIN_FAILURES_PER_ACCOUNT: "5",
    }));
    const c = new Client(app);
    await c.req("POST", "/api/auth/register", {
      householdName: "T",
      name: "Asha",
      email: "asha@example.com",
      password: "correct-horse-battery",
    });
    const attempt = (password: string, i: number) =>
      new Client(app).req(
        "POST",
        "/api/auth/login",
        { email: "ASHA@example.com", password },
        { headers: { "x-forwarded-for": `10.9.${i}.1` } },
      );
    for (let i = 0; i < 5; i++) expect((await attempt("wrong password!", i)).statusCode).toBe(401);
    // even the right password waits now: the attacker cannot learn which guess was right
    const blocked = await attempt("correct-horse-battery", 99);
    expect(blocked.statusCode).toBe(429);
    // another account is not affected
    const other = await new Client(app).req("POST", "/api/auth/login", {
      email: "nobody@example.com",
      password: "whatever-it-is",
    });
    expect(other.statusCode).toBe(401);
  });
});
