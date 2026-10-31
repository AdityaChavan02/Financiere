/**
 * Authentication: first-run registration (creates the household and its owner), login, logout, who-am-I.
 * Sessions are random tokens in an httpOnly SameSite=Lax cookie; the database stores only their hash.
 */

import { randomBytes } from "node:crypto";
import { LoginInput, localeFor, RegisterInput } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, SESSION_COOKIE } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, forbidden, HttpError } from "../errors.js";
import { checkSecondFactor } from "../second-factor.js";
import { hashPassword, hashToken, loginWaitSeconds, newSessionToken, verifyPassword } from "../security.js";
import { seedDefaultCategories } from "../seed.js";

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const { pool, config } = app;

  async function startSession(userId: string, userAgent: string, ip: string): Promise<string> {
    const { token, hash } = newSessionToken();
    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at, user_agent, ip)
       VALUES ($1, $2, now() + make_interval(days => $3), $4, $5)`,
      [hash, userId, config.SESSION_DAYS, userAgent.slice(0, 300), ip],
    );
    return token;
  }

  function cookieOptions() {
    return {
      path: "/",
      httpOnly: true,
      sameSite: "lax" as const,
      secure: config.COOKIE_SECURE,
      maxAge: config.SESSION_DAYS * 24 * 3600,
    };
  }

  /**
   * What the sign-in screen needs before anyone is signed in: the product's name, whether the app is
   * waiting for its first user, and whether a visitor may create their own household.
   */
  app.get("/status", async () => {
    const { rows } = await pool.query<{ n: string }>("SELECT count(*)::text AS n FROM users");
    const users = Number(rows[0]?.n ?? 0);
    const registrationOpen =
      config.REGISTRATION === "open" || (config.REGISTRATION === "first" && users === 0);
    return {
      needsSetup: users === 0,
      registrationOpen,
      registrationMode: config.REGISTRATION,
      product: { name: config.PRODUCT_NAME },
      // lets the screens ask the desktop-only questions only where they have an answer
      desktop: app.desktopEnabled,
    };
  });

  app.post(
    "/register",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const input = RegisterInput.parse(request.body);
      if (config.REGISTRATION === "closed") {
        throw forbidden("Registration is closed. Ask the household owner to add you.");
      }
      if (config.REGISTRATION === "open" && !input.acceptNotice) {
        throw badRequest("Please accept the terms and privacy notice to create an account");
      }
      const result = await withTransaction(pool, async (client) => {
        if (config.REGISTRATION === "first") {
          // serialise first-run: only the very first registration can succeed
          await client.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
          const { rows } = await client.query<{ n: string }>("SELECT count(*)::text AS n FROM users");
          if (Number(rows[0]?.n ?? 0) > 0) {
            throw forbidden("Registration is closed. Ask the household owner to add you.");
          }
        }
        // one email is one login, across every household
        const taken = await client.query("SELECT 1 FROM users WHERE lower(email) = $1", [input.email]);
        if (taken.rowCount) {
          throw new HttpError(409, "email_taken", "That email already has an account. Sign in instead.");
        }
        const h = await client.query<{ id: string }>(
          "INSERT INTO households (name, currency) VALUES ($1, $2) RETURNING id",
          [input.householdName, input.currency],
        );
        const householdId = h.rows[0]?.id as string;
        const u = await client.query<{ id: string }>(
          `INSERT INTO users (household_id, email, name, password_hash, role)
           VALUES ($1, $2, $3, $4, 'owner') RETURNING id`,
          [householdId, input.email, input.name, await hashPassword(input.password)],
        );
        await seedDefaultCategories(client, householdId);
        // what was agreed to, and which version of the text it was
        if (input.acceptNotice)
          for (const kind of ["terms", "privacy"])
            await client.query(
              "INSERT INTO consents (household_id, user_id, kind, version, granted) VALUES ($1,$2,$3,$4,true)",
              [householdId, u.rows[0]?.id, kind, config.NOTICE_VERSION],
            );
        return { userId: u.rows[0]?.id as string, householdId };
      });
      await audit(pool, request, "auth.register", "user", result.userId);
      const token = await startSession(result.userId, request.headers["user-agent"] ?? "", request.ip);
      void reply.setCookie(SESSION_COOKIE, token, cookieOptions());
      return reply.status(201).send({ ok: true });
    },
  );

  app.post(
    "/login",
    { config: { rateLimit: { max: config.LOGIN_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const input = LoginInput.parse(request.body);
      // per account, whatever address the attempts come from (the per-client limit alone can be dodged)
      const recent = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_events
          WHERE action = 'auth.login_failed' AND lower(detail->>'email') = $1
            AND at > now() - make_interval(mins => $2)`,
        [input.email, config.LOGIN_FAILURE_WINDOW_MINUTES],
      );
      if ((recent.rows[0]?.n ?? 0) >= config.LOGIN_FAILURES_PER_ACCOUNT) {
        throw new HttpError(
          429,
          "too_many_attempts",
          `Too many wrong passwords for this email. Wait ${config.LOGIN_FAILURE_WINDOW_MINUTES} minutes and try again.`,
        );
      }
      // a growing wait, never a wipe: from the fifth wrong password in a row, 30 s, then double, up to 15 minutes
      const streak = await pool.query<{ n: number; secs: number | null }>(
        `SELECT count(*)::int AS n, extract(epoch FROM now() - max(f.at))::float AS secs
           FROM audit_events f
          WHERE f.action = 'auth.login_failed' AND lower(f.detail->>'email') = $1
            AND f.at > now() - interval '24 hours'
            AND f.at > coalesce((SELECT max(s.at) FROM audit_events s WHERE s.action = 'auth.login'
                                  AND s.entity_id = (SELECT id::text FROM users WHERE lower(email) = $1)), '-infinity')`,
        [input.email],
      );
      const wait = loginWaitSeconds(streak.rows[0]?.n ?? 0);
      const left = Math.ceil(wait - (streak.rows[0]?.secs ?? Infinity));
      if (wait > 0 && left > 0)
        throw new HttpError(
          429,
          "too_many_attempts",
          `Too many wrong passwords. Try again in ${left} seconds.`,
          {
            retryAfterSeconds: left,
          },
        );
      const { rows } = await pool.query<{
        id: string;
        password_hash: string | null;
        disabled: boolean;
        totp_enabled_at: Date | null;
      }>("SELECT id, password_hash, disabled, totp_enabled_at FROM users WHERE lower(email) = $1", [
        input.email,
      ]);
      const user = rows[0];
      const ok = await verifyPassword(user && !user.disabled ? user.password_hash : null, input.password);
      if (!user || user.disabled || !ok) {
        await audit(pool, request, "auth.login_failed", "user", "", { email: input.email });
        // the same message for unknown user, wrong password and disabled account
        throw new HttpError(401, "invalid_credentials", "Email or password is not right");
      }
      if (user.totp_enabled_at) {
        // the password is right; the second step finishes the sign-in
        const challenge = randomBytes(32).toString("base64url");
        await pool.query(
          `INSERT INTO login_challenges (token_hash, user_id, expires_at)
           VALUES ($1, $2, now() + interval '5 minutes')`,
          [hashToken(challenge), user.id],
        );
        return { ok: true, mfaRequired: true, challenge };
      }
      const token = await startSession(user.id, request.headers["user-agent"] ?? "", request.ip);
      await audit(pool, request, "auth.login", "user", user.id);
      void reply.setCookie(SESSION_COOKIE, token, cookieOptions());
      return { ok: true };
    },
  );

  /** Second step after the password: an authenticator code or a recovery code. */
  app.post(
    "/mfa",
    { config: { rateLimit: { max: config.LOGIN_RATE_LIMIT_PER_MINUTE * 2, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = z
        .object({ challenge: z.string().min(20).max(100), code: z.string().trim().min(6).max(20) })
        .parse(request.body);
      const h = hashToken(body.challenge);
      // five wrong guesses burn the challenge; the person signs in again with the password
      const { rows } = await pool.query<{ user_id: string }>(
        `UPDATE login_challenges SET attempts = attempts + 1
          WHERE token_hash = $1 AND expires_at > now() AND attempts < 5
        RETURNING user_id`,
        [h],
      );
      const ch = rows[0];
      const fail = () => new HttpError(401, "bad_code", "That code is not right");
      if (!ch) throw new HttpError(401, "challenge_expired", "That sign-in took too long. Start again.");
      const dis = await pool.query<{ disabled: boolean }>("SELECT disabled FROM users WHERE id = $1", [
        ch.user_id,
      ]);
      if (dis.rows[0]?.disabled) throw fail();
      if (!(await checkSecondFactor(pool, app.cipher, ch.user_id, body.code))) {
        await audit(pool, request, "auth.mfa_failed", "user", ch.user_id);
        throw fail();
      }
      await pool.query("DELETE FROM login_challenges WHERE token_hash = $1", [h]);
      const token = await startSession(ch.user_id, request.headers["user-agent"] ?? "", request.ip);
      await audit(pool, request, "auth.login", "user", ch.user_id, { second: true });
      void reply.setCookie(SESSION_COOKIE, token, cookieOptions());
      return { ok: true };
    },
  );

  // --- invitations: look one up, then join with it ------------------------------------------------
  app.get<{ Querystring: { token?: string } }>(
    "/invitation",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request) => {
      const t = request.query.token ?? "";
      if (t.length < 20) return { valid: false };
      const { rows } = await pool.query<{ email: string; role: string; household: string }>(
        `SELECT i.email, i.role, h.name AS household
           FROM invitations i JOIN households h ON h.id = i.household_id
          WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`,
        [hashToken(t)],
      );
      const r = rows[0];
      return r ? { valid: true, email: r.email, role: r.role, household: r.household } : { valid: false };
    },
  );

  app.post(
    "/accept-invitation",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = z
        .object({
          token: z.string().min(20).max(100),
          name: z.string().trim().min(1).max(80),
          password: z.string().min(12, "Use at least 12 characters").max(200),
        })
        .parse(request.body);
      const userId = await withTransaction(pool, async (c) => {
        const { rows } = await c.query<{ household_id: string; email: string; role: string }>(
          `UPDATE invitations SET accepted_at = now()
            WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
          RETURNING household_id, email, role`,
          [hashToken(body.token)],
        );
        const inv = rows[0];
        if (!inv) throw badRequest("This invitation is no longer valid. Ask for a new one.");
        const taken = await c.query("SELECT 1 FROM users WHERE lower(email) = lower($1)", [inv.email]);
        if (taken.rowCount) throw badRequest("There is already a person with that email");
        const u = await c.query<{ id: string }>(
          `INSERT INTO users (household_id, email, name, password_hash, role)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [inv.household_id, inv.email.toLowerCase(), body.name, await hashPassword(body.password), inv.role],
        );
        return u.rows[0]?.id as string;
      });
      await audit(pool, request, "auth.invitation_accepted", "user", userId);
      const token = await startSession(userId, request.headers["user-agent"] ?? "", request.ip);
      void reply.setCookie(SESSION_COOKIE, token, cookieOptions());
      return reply.status(201).send({ ok: true });
    },
  );

  // --- password reset with a link an owner or admin issued -----------------------------------------
  app.post(
    "/reset-password",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request) => {
      const body = z
        .object({
          token: z.string().min(20).max(100),
          password: z.string().min(12, "Use at least 12 characters").max(200),
        })
        .parse(request.body);
      const userId = await withTransaction(pool, async (c) => {
        const { rows } = await c.query<{ user_id: string }>(
          `UPDATE password_resets SET used_at = now()
            WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
          [hashToken(body.token)],
        );
        const r = rows[0];
        if (!r) throw badRequest("This reset link is no longer valid. Ask for a new one.");
        await c.query("UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1", [
          r.user_id,
          await hashPassword(body.password),
        ]);
        await c.query("DELETE FROM sessions WHERE user_id = $1", [r.user_id]);
        await c.query("DELETE FROM login_challenges WHERE user_id = $1", [r.user_id]);
        return r.user_id;
      });
      await audit(pool, request, "auth.password_reset", "user", userId);
      return { ok: true };
    },
  );

  app.post("/logout", async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
    void reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/me", async (request) => {
    const a = requireAuth(request);
    return {
      user: { id: a.userId, name: a.name, email: a.email, role: a.role },
      via: a.via,
      household: {
        id: a.householdId,
        currency: a.currency,
        timezone: a.settings.timezone,
        locale: localeFor(a.currency, a.settings.locale),
        fiscalYearStartMonth: a.settings.fiscalYearStartMonth,
      },
      product: { name: config.PRODUCT_NAME },
    };
  });
}
