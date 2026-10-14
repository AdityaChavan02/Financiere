/**
 * Authentication: first-run registration (creates the household and its owner), login, logout, who-am-I.
 * Sessions are random tokens in an httpOnly SameSite=Lax cookie; the database stores only their hash.
 */
import { LoginInput, RegisterInput } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { requireAuth, SESSION_COOKIE } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { forbidden, HttpError } from "../errors.js";
import { hashPassword, hashToken, newSessionToken, verifyPassword } from "../security.js";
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

  /** Is the app waiting for its first user? Tells the UI whether to show "create your household". */
  app.get("/status", async () => {
    const { rows } = await pool.query<{ n: string }>("SELECT count(*)::text AS n FROM users");
    const users = Number(rows[0]?.n ?? 0);
    return { needsSetup: users === 0, registrationOpen: users === 0 && config.REGISTRATION === "open" };
  });

  app.post(
    "/register",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const input = RegisterInput.parse(request.body);
      const result = await withTransaction(pool, async (client) => {
        // serialise first-run: only the very first registration can succeed
        await client.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
        const { rows } = await client.query<{ n: string }>("SELECT count(*)::text AS n FROM users");
        if (Number(rows[0]?.n ?? 0) > 0 || config.REGISTRATION === "closed") {
          throw forbidden("Registration is closed. Ask the household owner to add you.");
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
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const input = LoginInput.parse(request.body);
      const { rows } = await pool.query<{ id: string; password_hash: string; disabled: boolean }>(
        "SELECT id, password_hash, disabled FROM users WHERE lower(email) = $1",
        [input.email],
      );
      const user = rows[0];
      const ok = await verifyPassword(user && !user.disabled ? user.password_hash : null, input.password);
      if (!user || user.disabled || !ok) {
        await audit(pool, request, "auth.login_failed", "user", "", { email: input.email });
        // the same message for unknown user, wrong password and disabled account
        throw new HttpError(401, "invalid_credentials", "Email or password is not right");
      }
      const token = await startSession(user.id, request.headers["user-agent"] ?? "", request.ip);
      await audit(pool, request, "auth.login", "user", user.id);
      void reply.setCookie(SESSION_COOKIE, token, cookieOptions());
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
      household: { id: a.householdId, currency: a.currency },
    };
  });
}
