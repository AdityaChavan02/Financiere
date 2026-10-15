/**
 * Your own sign-in security: password, authenticator app (TOTP) with recovery codes, signed-in
 * devices, and API keys. Everything here needs a person signed in with the browser, never an API key,
 * so a leaked key can not mint more keys or turn off the second factor.
 */
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireInteractive, SESSION_COOKIE } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, HttpError, notFound } from "../errors.js";
import { checkSecondFactor, issueRecoveryCodes } from "../second-factor.js";
import { hashPassword, hashToken, verifyPassword } from "../security.js";
import { newTotpSecret, otpauthUri, verifyTotp } from "../totp.js";

const ISSUER = "Financer";

export async function securityRoutes(app: FastifyInstance): Promise<void> {
  const { pool, cipher } = app;

  async function loadUser(userId: string) {
    const { rows } = await pool.query<{
      password_hash: string | null;
      totp_secret: string | null;
      totp_enabled_at: Date | null;
      totp_last_step: string | null;
      email: string;
    }>("SELECT password_hash, totp_secret, totp_enabled_at, totp_last_step, email FROM users WHERE id = $1", [
      userId,
    ]);
    const u = rows[0];
    if (!u) throw notFound("User not found");
    return u;
  }

  const checkFactor = (userId: string, code: string) => checkSecondFactor(pool, cipher, userId, code);

  app.get("/overview", async (request) => {
    const a = requireInteractive(request);
    const u = await loadUser(a.userId);
    const [codes, passkeys, ssos, keys] = await Promise.all([
      pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL",
        [a.userId],
      ),
      pool.query(
        "SELECT id, name, created_at, last_used_at FROM webauthn_credentials WHERE user_id = $1 ORDER BY created_at",
        [a.userId],
      ),
      pool.query("SELECT id, issuer, email, created_at FROM sso_identities WHERE user_id = $1", [a.userId]),
      pool.query("SELECT count(*)::text AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL", [
        a.userId,
      ]),
    ]);
    return {
      email: u.email,
      passwordSet: u.password_hash !== null,
      totpEnabled: u.totp_enabled_at !== null,
      recoveryCodesLeft: Number(codes.rows[0]?.n ?? 0),
      passkeys: passkeys.rows,
      ssoIdentities: ssos.rows,
      activeApiKeys: Number(keys.rows[0]?.n ?? 0),
    };
  });

  // --- password ---------------------------------------------------------------------------------
  app.post("/password", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request) => {
    const a = requireInteractive(request);
    const body = z
      .object({
        currentPassword: z.string().max(200).default(""),
        newPassword: z.string().min(12, "Use at least 12 characters").max(200),
      })
      .parse(request.body);
    const u = await loadUser(a.userId);
    if (u.password_hash !== null) {
      if (!(await verifyPassword(u.password_hash, body.currentPassword)))
        throw new HttpError(400, "wrong_password", "The current password is not right");
    }
    const hash = await hashPassword(body.newPassword);
    const current = request.cookies[SESSION_COOKIE];
    await withTransaction(pool, async (c) => {
      await c.query("UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1", [
        a.userId,
        hash,
      ]);
      // every other device signs out; this one stays
      await c.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [
        a.userId,
        current ? hashToken(current) : Buffer.alloc(0),
      ]);
    });
    await audit(pool, request, "auth.password_changed", "user", a.userId);
    return { ok: true };
  });

  // --- authenticator app --------------------------------------------------------------------------
  app.post("/totp/begin", async (request) => {
    const a = requireInteractive(request);
    const u = await loadUser(a.userId);
    if (u.totp_enabled_at) throw conflict("Two-step sign-in is already on");
    const secret = newTotpSecret();
    await pool.query("UPDATE users SET totp_secret = $2, totp_last_step = NULL WHERE id = $1", [
      a.userId,
      cipher.encrypt(secret, "user.totp"),
    ]);
    return { secret, uri: otpauthUri(secret, u.email, ISSUER) };
  });

  app.post(
    "/totp/enable",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request) => {
      const a = requireInteractive(request);
      const { code } = z
        .object({
          code: z
            .string()
            .trim()
            .regex(/^\d{6}$/, "Enter the 6 digits"),
        })
        .parse(request.body);
      const u = await loadUser(a.userId);
      if (u.totp_enabled_at) throw conflict("Two-step sign-in is already on");
      if (!u.totp_secret) throw badRequest("Start the setup first");
      const step = verifyTotp(cipher.decrypt(u.totp_secret, "user.totp"), code);
      if (step === null)
        throw new HttpError(400, "bad_code", "That code is not right. Check the time on your phone.");
      const codes = await withTransaction(pool, async (c) => {
        await c.query("UPDATE users SET totp_enabled_at = now(), totp_last_step = $2 WHERE id = $1", [
          a.userId,
          step,
        ]);
        return issueRecoveryCodes(c, a.userId);
      });
      await audit(pool, request, "auth.totp_enabled", "user", a.userId);
      return { recoveryCodes: codes };
    },
  );

  app.post(
    "/totp/disable",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request) => {
      const a = requireInteractive(request);
      const body = z
        .object({ password: z.string().max(200).default(""), code: z.string().trim().min(6).max(20) })
        .parse(request.body);
      const u = await loadUser(a.userId);
      if (!u.totp_enabled_at) throw conflict("Two-step sign-in is not on");
      if (u.password_hash !== null && !(await verifyPassword(u.password_hash, body.password)))
        throw new HttpError(400, "wrong_password", "The password is not right");
      if (!(await checkFactor(a.userId, body.code)))
        throw new HttpError(400, "bad_code", "That code is not right");
      await withTransaction(pool, async (c) => {
        await c.query(
          "UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $1",
          [a.userId],
        );
        await c.query("DELETE FROM mfa_recovery_codes WHERE user_id = $1", [a.userId]);
      });
      await audit(pool, request, "auth.totp_disabled", "user", a.userId);
      return { ok: true };
    },
  );

  app.post(
    "/recovery-codes",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request) => {
      const a = requireInteractive(request);
      const { code } = z.object({ code: z.string().trim().min(6).max(20) }).parse(request.body);
      const u = await loadUser(a.userId);
      if (!u.totp_enabled_at) throw conflict("Turn on two-step sign-in first");
      if (!/^\d{6}$/.test(code)) throw badRequest("Enter a code from your authenticator app");
      if (!(await checkFactor(a.userId, code)))
        throw new HttpError(400, "bad_code", "That code is not right");
      const codes = await withTransaction(pool, (c) => issueRecoveryCodes(c, a.userId));
      await audit(pool, request, "auth.recovery_codes_regenerated", "user", a.userId);
      return { recoveryCodes: codes };
    },
  );

  // --- devices (sessions) ------------------------------------------------------------------------
  app.get("/sessions", async (request) => {
    const a = requireInteractive(request);
    const current = request.cookies[SESSION_COOKIE];
    const { rows } = await pool.query<{
      id: string;
      created_at: Date;
      last_seen_at: Date;
      user_agent: string;
      ip: string;
      expires_at: Date;
    }>(
      `SELECT encode(token_hash, 'hex') AS id, created_at, last_seen_at, user_agent, ip, expires_at
         FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY last_seen_at DESC`,
      [a.userId],
    );
    const currentId = current ? hashToken(current).toString("hex") : "";
    return {
      sessions: rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at,
        userAgent: r.user_agent,
        ip: r.ip,
        current: r.id === currentId,
      })),
    };
  });

  app.delete<{ Params: { id: string } }>("/sessions/:id", async (request) => {
    const a = requireInteractive(request);
    if (!/^[0-9a-f]{64}$/.test(request.params.id)) throw notFound();
    const r = await pool.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash = decode($2, 'hex')", [
      a.userId,
      request.params.id,
    ]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  app.post("/sessions/revoke-others", async (request) => {
    const a = requireInteractive(request);
    const current = request.cookies[SESSION_COOKIE];
    const r = await pool.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [
      a.userId,
      current ? hashToken(current) : Buffer.alloc(0),
    ]);
    return { revoked: r.rowCount ?? 0 };
  });

  // --- API keys ----------------------------------------------------------------------------------
  app.get("/api-keys", async (request) => {
    const a = requireInteractive(request);
    const { rows } = await pool.query(
      `SELECT id, name, prefix, scope, created_at AS "createdAt", last_used_at AS "lastUsedAt",
              expires_at AS "expiresAt", revoked_at AS "revokedAt"
         FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC`,
      [a.userId],
    );
    return { keys: rows };
  });

  app.post("/api-keys", async (request, reply) => {
    const a = requireInteractive(request);
    const body = z
      .object({
        name: z.string().trim().min(1).max(60),
        scope: z.enum(["read", "write"]),
        expiresInDays: z.number().int().min(1).max(730).nullable().default(null),
      })
      .parse(request.body);
    const { rows: open } = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL",
      [a.userId],
    );
    if (Number(open[0]?.n ?? 0) >= 20) throw badRequest("You already have 20 active keys. Revoke one first.");
    const key = `fnc_${randomBytes(32).toString("base64url")}`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO api_keys (household_id, user_id, name, prefix, token_hash, scope, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END)
       RETURNING id`,
      [a.householdId, a.userId, body.name, key.slice(0, 8), hashToken(key), body.scope, body.expiresInDays],
    );
    await audit(pool, request, "auth.api_key_created", "api_key", rows[0]?.id ?? "", {
      name: body.name,
      scope: body.scope,
    });
    return reply.status(201).send({ id: rows[0]?.id, key, note: "Copy it now. It is not shown again." });
  });

  app.delete<{ Params: { id: string } }>("/api-keys/:id", async (request) => {
    const a = requireInteractive(request);
    const r = await pool.query(
      "UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
      [request.params.id, a.userId],
    );
    if (!r.rowCount) throw notFound();
    await audit(pool, request, "auth.api_key_revoked", "api_key", request.params.id);
    return { ok: true };
  });
}
