import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  findDeviceToken,
  issueDeviceToken,
  openToken,
  registerDesktopRemember,
  sealToken,
} from "../src/desktop-remember.js";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let userId = "";
const dir = mkdtempSync(join(tmpdir(), "financiere-remember-"));
const file = join(dir, "remember.bin");
const deviceKey = randomBytes(32);
const nonce = randomBytes(24).toString("hex");
const PASSWORD = "a long remember password";

const rows = async () =>
  (await app.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM device_tokens")).rows[0]?.n ?? 0;

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  registerDesktopRemember(app, { deviceKey, nonce, file });
  owner = new Client(app);
  const r = await owner.req("POST", "/api/auth/register", {
    householdName: "Remember",
    name: "Owner",
    email: "remember@example.com",
    password: PASSWORD,
    currency: "INR",
  });
  expect(r.statusCode).toBe(201);
  userId = owner.json<{ user: { id: string } }>(await owner.req("GET", "/api/auth/me")).user.id;
});
afterAll(async () => {
  await close();
  rmSync(dir, { recursive: true, force: true });
});

describe("remember me on this computer", () => {
  it("is reported as available, and not yet remembered", async () => {
    const anon = new Client(app);
    expect(anon.json(await anon.req("GET", "/api/desktop/status"))).toEqual({
      enabled: true,
      remembered: false,
    });
  });

  it("asking to be remembered needs a signed-in person", async () => {
    const anon = new Client(app);
    expect((await anon.req("POST", "/api/desktop/remember", {})).statusCode).toBe(401);
    expect(existsSync(file)).toBe(false);
  });

  it("stores only a hash on the server and an encrypted token in the file", async () => {
    expect((await owner.req("POST", "/api/desktop/remember", {})).statusCode).toBe(200);
    expect(await rows()).toBe(1);
    const token = openToken(deviceKey, readFileSync(file));
    expect(token).toBeTruthy();
    const stored = await app.pool.query("SELECT 1 FROM device_tokens WHERE token_hash = decode($1, 'hex')", [
      Buffer.from(token as string).toString("hex"),
    ]);
    expect(stored.rowCount).toBe(0); // the row holds a hash, not the token
    expect(readFileSync(file).includes(Buffer.from(token as string))).toBe(false);
    expect(owner.json(await owner.req("GET", "/api/desktop/status"))).toEqual({
      enabled: true,
      remembered: true,
    });
  });

  it("the launch nonce works once, only with the right value, and replaces the token", async () => {
    const before = readFileSync(file);
    const oldToken = openToken(deviceKey, before) as string;
    const app2 = new Client(app);

    const wrong = await app2.req("GET", "/api/desktop/resume?nonce=wrong");
    expect(wrong.statusCode).toBe(302);
    expect(wrong.headers["set-cookie"]).toBeUndefined();
    expect(readFileSync(file).equals(before)).toBe(true); // a wrong guess changes nothing

    const ok = await app2.req("GET", `/api/desktop/resume?nonce=${nonce}`);
    expect(ok.statusCode).toBe(302);
    expect(ok.headers.location).toBe("/");
    expect(ok.headers["set-cookie"]).toBeDefined();
    expect(app2.json<{ user: { id: string } }>(await app2.req("GET", "/api/auth/me")).user.id).toBe(userId);

    // replaced: the file holds a new token, the old one is dead, one row remains
    const newToken = openToken(deviceKey, readFileSync(file)) as string;
    expect(newToken).not.toBe(oldToken);
    expect(await findDeviceToken(app.pool, oldToken)).toBeNull();
    expect(await findDeviceToken(app.pool, newToken)).not.toBeNull();
    expect(await rows()).toBe(1);

    // single use
    const again = new Client(app);
    const second = await again.req("GET", `/api/desktop/resume?nonce=${nonce}`);
    expect(second.headers["set-cookie"]).toBeUndefined();
    expect((await again.req("GET", "/api/auth/me")).statusCode).toBe(401);
  });

  it("a token stops working when it expires, when the password changes, or when the account is turned off", async () => {
    const token = await issueDeviceToken(app.pool, userId);
    expect(await findDeviceToken(app.pool, token)).not.toBeNull();

    await app.pool.query("UPDATE device_tokens SET expires_at = now() - interval '1 minute'");
    expect(await findDeviceToken(app.pool, token)).toBeNull();
    await app.pool.query("DELETE FROM device_tokens");

    const t2 = await issueDeviceToken(app.pool, userId);
    await app.pool.query("UPDATE users SET password_changed_at = now() + interval '1 second' WHERE id = $1", [
      userId,
    ]);
    expect(await findDeviceToken(app.pool, t2)).toBeNull();
    await app.pool.query("UPDATE users SET password_changed_at = NULL WHERE id = $1", [userId]);

    const t3 = await issueDeviceToken(app.pool, userId);
    expect(await findDeviceToken(app.pool, t3)).not.toBeNull();
    await app.pool.query("UPDATE users SET disabled = true WHERE id = $1", [userId]);
    expect(await findDeviceToken(app.pool, t3)).toBeNull();
    await app.pool.query("UPDATE users SET disabled = false WHERE id = $1", [userId]);
  });

  it("'Forget this computer' removes the file and every token", async () => {
    await owner.req("POST", "/api/desktop/remember", {});
    expect(existsSync(file)).toBe(true);
    expect((await owner.req("DELETE", "/api/desktop/remember")).statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(await rows()).toBe(0);
  });

  it("'sign out everywhere' also forgets this computer", async () => {
    await owner.req("POST", "/api/desktop/remember", {});
    expect(existsSync(file)).toBe(true);
    expect((await owner.req("POST", "/api/security/sessions/revoke-others", {})).statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(await rows()).toBe(0);
  });

  it("a normal sign-out also forgets this computer, so the next launch asks for the password", async () => {
    await owner.req("POST", "/api/desktop/remember", {});
    expect(existsSync(file)).toBe(true);
    expect((await owner.req("POST", "/api/auth/logout", {})).statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(await rows()).toBe(0);
  });
});

describe("a damaged or foreign token file", () => {
  it("never signs anyone in, and is removed", async () => {
    const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
    const dir2 = mkdtempSync(join(tmpdir(), "financiere-remember2-"));
    const file2 = join(dir2, "remember.bin");
    const nonce2 = randomBytes(24).toString("hex");
    registerDesktopRemember(f.app, { deviceKey: randomBytes(32), nonce: nonce2, file: file2 });
    try {
      const me = new Client(f.app);
      const reg = await me.req("POST", "/api/auth/register", {
        householdName: "Other",
        name: "Owner",
        email: "other@example.com",
        password: PASSWORD,
        currency: "INR",
      });
      expect(reg.statusCode).toBe(201);
      await me.req("POST", "/api/desktop/remember", {});
      // the folder copied to another user or computer: sealed under a different key
      writeFileSync(file2, sealToken(randomBytes(32), "a-token-from-elsewhere"));
      const relaunched = new Client(f.app);
      const r = await relaunched.req("GET", `/api/desktop/resume?nonce=${nonce2}`);
      expect(r.statusCode).toBe(302);
      expect(r.headers["set-cookie"]).toBeUndefined();
      expect((await relaunched.req("GET", "/api/auth/me")).statusCode).toBe(401);
      expect(existsSync(file2)).toBe(false);
    } finally {
      await f.close();
      rmSync(dir2, { recursive: true, force: true });
    }
  }, 60_000);
});
