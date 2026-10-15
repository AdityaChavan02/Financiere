/**
 * Passkeys (WebAuthn): sign in with a fingerprint, face or device PIN instead of a password.
 *
 * A passkey is a discoverable credential with user verification required, so a single touch is both
 * "something you have" and "something you are": it also stands in for the second step. The challenge is
 * single-use and kept for five minutes. The signature counter is checked so a cloned authenticator is
 * noticed. Verification itself is the audited @simplewebauthn/server library.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireInteractive, SESSION_COOKIE } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { newSessionToken } from "../security.js";

const RP_NAME = "Financer";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Where the browser thinks it is. Behind the proxy this comes from the forwarded headers. */
function relyingParty(app: FastifyInstance, request: FastifyRequest): { rpID: string; origin: string } {
  const configured = app.config.PUBLIC_URL;
  if (configured) {
    const u = new URL(configured);
    return { rpID: app.config.WEBAUTHN_RP_ID || u.hostname, origin: u.origin };
  }
  const proto = request.protocol;
  const host = request.hostname; // may include the port
  const hostname = host.replace(/:\d+$/, "");
  return { rpID: app.config.WEBAUTHN_RP_ID || hostname, origin: `${proto}://${host}` };
}

const Response = z.object({ id: z.string().min(1).max(1024) }).passthrough();

export async function passkeyRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  async function putState(
    kind: "passkey_register" | "passkey_login",
    handle: string,
    userId: string | null,
    data: Record<string, unknown>,
  ) {
    await pool.query("DELETE FROM auth_states WHERE expires_at < now()");
    await pool.query(
      `INSERT INTO auth_states (key, kind, user_id, data, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '5 minutes')`,
      [sha(handle), kind, userId, data],
    );
  }

  /** Reads and removes: a challenge works once. */
  async function takeState(kind: string, handle: string, userId?: string) {
    const { rows } = await pool.query<{ data: { challenge: string } }>(
      `DELETE FROM auth_states
        WHERE key = $1 AND kind = $2 AND expires_at > now() AND ($3::uuid IS NULL OR user_id = $3)
      RETURNING data`,
      [sha(handle), kind, userId ?? null],
    );
    const r = rows[0];
    if (!r) throw new HttpError(400, "challenge_expired", "That took too long. Please try again.");
    return r.data;
  }

  // --- adding a passkey (signed in) ----------------------------------------------------------------
  app.post("/api/security/passkeys/options", async (request) => {
    const a = requireInteractive(request);
    const { rpID } = relyingParty(app, request);
    const existing = await pool.query<{ credential_id: string; transports: string[] }>(
      "SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = $1",
      [a.userId],
    );
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID,
      userName: a.email,
      userDisplayName: a.name,
      userID: Buffer.from(a.userId.replace(/-/g, ""), "hex"),
      attestationType: "none",
      excludeCredentials: existing.rows.map((c) => ({
        id: c.credential_id,
        transports: c.transports as never,
      })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    await putState("passkey_register", `reg:${a.userId}`, a.userId, { challenge: options.challenge });
    return options;
  });

  app.post("/api/security/passkeys", async (request, reply) => {
    const a = requireInteractive(request);
    const body = z
      .object({ response: Response, name: z.string().trim().min(1).max(60).default("Passkey") })
      .parse(request.body);
    const { rpID, origin } = relyingParty(app, request);
    const st = await takeState("passkey_register", `reg:${a.userId}`, a.userId);
    let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response as never,
        expectedChallenge: st.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch {
      throw badRequest("The passkey could not be verified");
    }
    if (!verification.verified) throw badRequest("The passkey could not be verified");
    const c = verification.registrationInfo.credential;
    await pool.query(
      `INSERT INTO webauthn_credentials (user_id, credential_id, public_key, counter, transports, name)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        a.userId,
        c.id,
        Buffer.from(c.publicKey).toString("base64url"),
        c.counter,
        c.transports ?? [],
        body.name,
      ],
    );
    await audit(pool, request, "auth.passkey_added", "user", a.userId, { name: body.name });
    return reply.status(201).send({ ok: true });
  });

  app.delete<{ Params: { id: string } }>("/api/security/passkeys/:id", async (request) => {
    const a = requireInteractive(request);
    const { rows } = await pool.query<{ has_password: boolean; passkeys: string; sso: string }>(
      `SELECT (u.password_hash IS NOT NULL) AS has_password,
              (SELECT count(*) FROM webauthn_credentials w WHERE w.user_id = u.id)::text AS passkeys,
              (SELECT count(*) FROM sso_identities s WHERE s.user_id = u.id)::text AS sso
         FROM users u WHERE u.id = $1`,
      [a.userId],
    );
    const u = rows[0];
    if (u && !u.has_password && Number(u.passkeys) <= 1 && Number(u.sso) === 0)
      throw badRequest("This is your only way to sign in. Add another one first.");
    const r = await pool.query("DELETE FROM webauthn_credentials WHERE id = $1 AND user_id = $2", [
      request.params.id,
      a.userId,
    ]);
    if (!r.rowCount) throw notFound();
    await audit(pool, request, "auth.passkey_removed", "user", a.userId);
    return { ok: true };
  });

  // --- signing in with one (not signed in) ---------------------------------------------------------
  app.post(
    "/api/auth/passkey/options",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request) => {
      const { rpID } = relyingParty(app, request);
      const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
      const handle = randomBytes(24).toString("base64url");
      await putState("passkey_login", handle, null, { challenge: options.challenge });
      return { options, handle };
    },
  );

  app.post(
    "/api/auth/passkey/verify",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = z.object({ handle: z.string().min(20).max(100), response: Response }).parse(request.body);
      const { rpID, origin } = relyingParty(app, request);
      const st = await takeState("passkey_login", body.handle);
      const { rows } = await pool.query<{
        id: string;
        user_id: string;
        public_key: string;
        counter: string;
        transports: string[];
        disabled: boolean;
      }>(
        `SELECT w.id, w.user_id, w.public_key, w.counter::text, w.transports, u.disabled
           FROM webauthn_credentials w JOIN users u ON u.id = w.user_id
          WHERE w.credential_id = $1`,
        [body.response.id],
      );
      const cred = rows[0];
      const fail = () => new HttpError(401, "invalid_credentials", "That passkey was not accepted");
      if (!cred || cred.disabled) throw fail();
      let v: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
      try {
        v = await verifyAuthenticationResponse({
          response: body.response as never,
          expectedChallenge: st.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: body.response.id,
            publicKey: Buffer.from(cred.public_key, "base64url"),
            counter: Number(cred.counter),
            transports: cred.transports as never,
          },
        });
      } catch {
        await audit(pool, request, "auth.passkey_failed", "user", cred.user_id);
        throw fail();
      }
      if (!v.verified) throw fail();
      await pool.query("UPDATE webauthn_credentials SET counter = $2, last_used_at = now() WHERE id = $1", [
        cred.id,
        v.authenticationInfo.newCounter,
      ]);
      const { token, hash } = newSessionToken();
      await pool.query(
        `INSERT INTO sessions (token_hash, user_id, expires_at, user_agent, ip)
         VALUES ($1, $2, now() + make_interval(days => $3), $4, $5)`,
        [
          hash,
          cred.user_id,
          app.config.SESSION_DAYS,
          (request.headers["user-agent"] ?? "").slice(0, 300),
          request.ip,
        ],
      );
      await audit(pool, request, "auth.login", "user", cred.user_id, { passkey: true });
      void reply.setCookie(SESSION_COOKIE, token, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: app.config.COOKIE_SECURE,
        maxAge: app.config.SESSION_DAYS * 24 * 3600,
      });
      return { ok: true };
    },
  );
}
