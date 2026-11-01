/**
 * Desktop "Remember me on this computer".
 *
 * What it does: after a normal password sign-in the person may ask to be remembered. The server issues a random,
 * revocable device token (only its hash is stored, with an expiry). The token is sealed with AES-256-GCM under a
 * device key into one file in the data folder; the device key itself is kept only in the Windows Credential Manager
 * and handed to this process at start. At launch the app opens `/api/desktop/resume?nonce=...` with a one-time nonce
 * that exists only inside the app; the token is exchanged for a normal session cookie and replaced by a fresh one.
 * The password is never stored.
 *
 * What it protects against: another program or a website reaching the resume address (it needs the nonce, once, from
 * this machine); someone copying the data folder to another computer or user (the file is useless without the key);
 * a stolen or old token (it expires, is replaced on every use, dies on password change, is removed by "Forget this
 * computer" and "sign out everywhere", and fails if the account is turned off).
 *
 * What it does NOT protect against: malware running as the same Windows user, which can read the Credential Manager,
 * this process's environment and the person's session just as the person can. Nothing in a desktop app stops that.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { requireInteractive, SESSION_COOKIE } from "./app.js";
import { audit } from "./audit.js";
import { type Queryable, withTransaction } from "./db.js";
import { hashToken, newSessionToken, safeEqual } from "./security.js";

export const REMEMBER_DAYS = 90;
const FORMAT = 1;
const AAD = Buffer.from("financiere-remember-v1");

/** version(1) | nonce(12) | ciphertext | tag(16). Tampering, a wrong key or a truncated file all fail the same way. */
export function sealToken(key: Buffer, token: string): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([FORMAT]), nonce, body, cipher.getAuthTag()]);
}

export function openToken(key: Buffer, blob: Buffer): string | null {
  if (blob.length < 1 + 12 + 16 || blob[0] !== FORMAT) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(1, 13), { authTagLength: 16 });
    decipher.setAAD(AAD);
    decipher.setAuthTag(blob.subarray(blob.length - 16));
    return Buffer.concat([decipher.update(blob.subarray(13, blob.length - 16)), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    return null;
  }
}

/** A fresh random token for this user; its hash is stored, never the token. */
export async function issueDeviceToken(db: Queryable, userId: string): Promise<string> {
  await db.query("DELETE FROM device_tokens WHERE expires_at < now()");
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `INSERT INTO device_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3))`,
    [userId, hashToken(token), REMEMBER_DAYS],
  );
  return token;
}

/**
 * Valid only if not expired, the account is on, and the password has not changed since the token was issued.
 * Returns the user and the id of the row so the caller can replace it.
 */
export async function findDeviceToken(
  db: Queryable,
  token: string,
): Promise<{ id: string; userId: string } | null> {
  const { rows } = await db.query<{ id: string; user_id: string }>(
    `SELECT t.id, t.user_id FROM device_tokens t
       JOIN users u ON u.id = t.user_id AND NOT u.disabled
      WHERE t.token_hash = $1 AND t.expires_at > now()
        AND (u.password_changed_at IS NULL OR u.password_changed_at < t.created_at)`,
    [hashToken(token)],
  );
  const r = rows[0];
  return r ? { id: r.id, userId: r.user_id } : null;
}

export async function revokeDeviceToken(db: Queryable, token: string): Promise<void> {
  await db.query("DELETE FROM device_tokens WHERE token_hash = $1", [hashToken(token)]);
}

export async function revokeDeviceTokensOf(db: Queryable, userId: string): Promise<void> {
  await db.query("DELETE FROM device_tokens WHERE user_id = $1", [userId]);
}

export interface RememberOptions {
  /** 32 bytes, from the Windows Credential Manager. */
  deviceKey: Buffer;
  /** Random, known only to the app window and this process for this launch. */
  nonce: string;
  /** The sealed token file in the data folder. */
  file: string;
}

const LOCAL = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function registerDesktopRemember(app: FastifyInstance, o: RememberOptions): void {
  const { pool, config } = app;
  app.desktopEnabled = true;
  let nonceUsed = false;

  const readToken = (): string | null => {
    if (!existsSync(o.file)) return null;
    try {
      return openToken(o.deviceKey, readFileSync(o.file));
    } catch {
      return null;
    }
  };

  /** Removes this computer's remembered sign-in: the file, and the token it held. */
  async function forget(userId?: string): Promise<void> {
    const held = readToken();
    if (held) await revokeDeviceToken(pool, held);
    if (userId) await revokeDeviceTokensOf(pool, userId);
    rmSync(o.file, { force: true });
  }

  app.register(
    async (r) => {
      r.get("/status", async (request) => ({
        enabled: true,
        remembered: request.auth ? existsSync(o.file) : false,
      }));

      r.post("/remember", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request) => {
        const a = requireInteractive(request);
        const old = readToken();
        const token = await issueDeviceToken(pool, a.userId);
        writeFileSync(o.file, sealToken(o.deviceKey, token), { mode: 0o600 });
        if (old) await revokeDeviceToken(pool, old);
        await audit(pool, request, "auth.remember_on", "user", a.userId);
        return { ok: true };
      });

      r.delete("/remember", async (request) => {
        const a = requireInteractive(request);
        await forget(a.userId);
        await audit(pool, request, "auth.remember_off", "user", a.userId);
        return { ok: true };
      });

      r.get<{ Querystring: { nonce?: string } }>(
        "/resume",
        { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
        async (request, reply) => {
          void reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer");
          const given = typeof request.query.nonce === "string" ? request.query.nonce : "";
          // a wrong guess changes nothing: only the real nonce, once, from this machine, does anything
          if (nonceUsed || !LOCAL.has(request.socket.remoteAddress ?? "") || !safeEqual(given, o.nonce))
            return reply.redirect("/");
          nonceUsed = true;
          const held = readToken();
          const found = held ? await findDeviceToken(pool, held) : null;
          if (!held || !found) {
            rmSync(o.file, { force: true });
            return reply.redirect("/");
          }
          // sign in, and replace the token so a copy of the old one is worth nothing
          const session = newSessionToken();
          const next = await withTransaction(pool, async (c) => {
            await c.query(
              `INSERT INTO sessions (token_hash, user_id, expires_at, user_agent, ip)
               VALUES ($1, $2, now() + make_interval(days => $3), 'desktop remembered sign-in', '127.0.0.1')`,
              [session.hash, found.userId, config.SESSION_DAYS],
            );
            return issueDeviceToken(c, found.userId);
          });
          writeFileSync(o.file, sealToken(o.deviceKey, next), { mode: 0o600 });
          await pool.query("DELETE FROM device_tokens WHERE id = $1", [found.id]);
          void reply.setCookie(SESSION_COOKIE, session.token, {
            path: "/",
            httpOnly: true,
            sameSite: "lax",
            secure: config.COOKIE_SECURE,
            maxAge: config.SESSION_DAYS * 24 * 3600,
          });
          await audit(pool, request, "auth.login", "user", found.userId, { remembered: true });
          return reply.redirect("/");
        },
      );
    },
    { prefix: "/api/desktop" },
  );

  // signing out, and "sign out everywhere", also forget this computer (a person who signs out expects to be
  // asked for the password next time); a changed password is caught by the token check itself.
  // This runs before the reply is sent, so the person is never told "signed out" while this computer still remembers them.
  app.addHook("onSend", async (request, reply, payload) => {
    const path = request.url.split("?")[0];
    if (
      request.method === "POST" &&
      (path === "/api/security/sessions/revoke-others" || path === "/api/auth/logout") &&
      reply.statusCode < 300 &&
      request.auth
    )
      await forget(request.auth.userId);
    return payload;
  });
}
