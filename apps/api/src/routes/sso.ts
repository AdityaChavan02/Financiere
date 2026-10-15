/**
 * Single sign-on with any OpenID Connect provider (Google, Microsoft, Authentik, Keycloak ...).
 *
 * Authorization-code flow with PKCE (S256), a random `state` and `nonce`, the ID token verified
 * against the provider's published keys (issuer, audience, expiry, nonce). Nobody is created out of
 * thin air: a person signs in only if their provider identity is already linked, or their *verified*
 * email matches an existing person, or a pending invitation was issued to that email.
 *
 * The provider is trusted to have done the second step, so a local authenticator code is not asked.
 */
import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { requireInteractive, SESSION_COOKIE } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { newSessionToken } from "../security.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

export async function ssoRoutes(app: FastifyInstance): Promise<void> {
  const { pool, config } = app;
  const enabled = Boolean(config.OIDC_ISSUER && config.OIDC_CLIENT_ID && config.PUBLIC_URL);
  const redirectUri = `${config.PUBLIC_URL.replace(/\/$/, "")}/api/auth/sso/callback`;

  let cached: { doc: Discovery; jwks: ReturnType<typeof createRemoteJWKSet>; at: number } | undefined;
  async function discover() {
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached;
    const url = `${config.OIDC_ISSUER.replace(/\/$/, "")}/.well-known/openid-configuration`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`discovery ${res.status}`);
    const doc = (await res.json()) as Discovery;
    if (doc.issuer.replace(/\/$/, "") !== config.OIDC_ISSUER.replace(/\/$/, ""))
      throw new Error("issuer mismatch");
    cached = { doc, jwks: createRemoteJWKSet(new URL(doc.jwks_uri)), at: Date.now() };
    return cached;
  }

  app.get("/api/auth/sso/config", async () => ({
    enabled,
    name: enabled ? config.OIDC_NAME || "Single sign-on" : "",
  }));

  app.get(
    "/api/auth/sso/start",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (!enabled) throw notFound("Single sign-on is not set up");
      const { doc } = await discover();
      const state = randomBytes(24).toString("base64url");
      const nonce = randomBytes(24).toString("base64url");
      const verifier = randomBytes(48).toString("base64url");
      await pool.query("DELETE FROM auth_states WHERE expires_at < now()");
      await pool.query(
        `INSERT INTO auth_states (key, kind, data, expires_at)
       VALUES ($1, 'sso', $2, now() + interval '10 minutes')`,
        [sha(state), { nonce, verifier }],
      );
      const u = new URL(doc.authorization_endpoint);
      u.search = new URLSearchParams({
        response_type: "code",
        client_id: config.OIDC_CLIENT_ID,
        redirect_uri: redirectUri,
        scope: "openid email profile",
        state,
        nonce,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      void request;
      return reply.redirect(u.toString());
    },
  );

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    "/api/auth/sso/callback",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const back = (why: string) => reply.redirect(`/login?sso=${why}`);
      if (!enabled) return back("off");
      const { code, state, error } = request.query;
      if (error || !code || !state) return back("cancelled");
      // the state is spent whatever happens next
      const st = await pool.query<{ data: { nonce: string; verifier: string } }>(
        `DELETE FROM auth_states WHERE key = $1 AND kind = 'sso' AND expires_at > now() RETURNING data`,
        [sha(state)],
      );
      const saved = st.rows[0]?.data;
      if (!saved) return back("expired");

      let claims: { sub: string; email?: string; email_verified?: boolean; name?: string };
      try {
        const { doc, jwks } = await discover();
        const tokenRes = await fetch(doc.token_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: config.OIDC_CLIENT_ID,
            client_secret: config.OIDC_CLIENT_SECRET,
            code_verifier: saved.verifier,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!tokenRes.ok) return back("error");
        const tokens = (await tokenRes.json()) as { id_token?: string };
        if (!tokens.id_token) return back("error");
        const { payload } = await jwtVerify(tokens.id_token, jwks, {
          issuer: doc.issuer,
          audience: config.OIDC_CLIENT_ID,
        });
        if (payload.nonce !== saved.nonce) return back("error");
        claims = payload as typeof claims;
      } catch (err) {
        request.log.warn({ err }, "sso callback failed");
        return back("error");
      }

      const issuer = config.OIDC_ISSUER.replace(/\/$/, "");
      const email = (claims.email ?? "").toLowerCase();
      const verified = claims.email_verified === true;

      const userId = await withTransaction(pool, async (c) => {
        const known = await c.query<{ user_id: string }>(
          "SELECT user_id FROM sso_identities WHERE issuer = $1 AND subject = $2",
          [issuer, claims.sub],
        );
        if (known.rows[0]) {
          await c.query(
            "UPDATE sso_identities SET last_login_at = now() WHERE issuer = $1 AND subject = $2",
            [issuer, claims.sub],
          );
          return known.rows[0].user_id;
        }
        if (!email || !verified) return null; // never match on an unverified address
        let uid: string | undefined;
        const existing = await c.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1", [
          email,
        ]);
        uid = existing.rows[0]?.id;
        if (!uid) {
          const inv = await c.query<{ household_id: string; role: string }>(
            `UPDATE invitations SET accepted_at = now()
              WHERE lower(email) = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
            RETURNING household_id, role`,
            [email],
          );
          const i = inv.rows[0];
          if (!i) return null;
          const created = await c.query<{ id: string }>(
            `INSERT INTO users (household_id, email, name, password_hash, role)
             VALUES ($1, $2, $3, NULL, $4) RETURNING id`,
            [i.household_id, email, (claims.name ?? email).slice(0, 80), i.role],
          );
          uid = created.rows[0]?.id;
        }
        if (!uid) return null;
        await c.query(
          `INSERT INTO sso_identities (user_id, issuer, subject, email, last_login_at)
           VALUES ($1, $2, $3, $4, now())`,
          [uid, issuer, claims.sub, email],
        );
        return uid;
      });
      if (!userId) {
        await audit(pool, request, "auth.sso_refused", "user", "", { email });
        return back("not_invited");
      }
      const dis = await pool.query<{ disabled: boolean }>("SELECT disabled FROM users WHERE id = $1", [
        userId,
      ]);
      if (dis.rows[0]?.disabled) return back("disabled");

      const { token, hash } = newSessionToken();
      await pool.query(
        `INSERT INTO sessions (token_hash, user_id, expires_at, user_agent, ip)
         VALUES ($1, $2, now() + make_interval(days => $3), $4, $5)`,
        [hash, userId, config.SESSION_DAYS, (request.headers["user-agent"] ?? "").slice(0, 300), request.ip],
      );
      await audit(pool, request, "auth.login", "user", userId, { sso: true });
      void reply.setCookie(SESSION_COOKIE, token, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: config.COOKIE_SECURE,
        maxAge: config.SESSION_DAYS * 24 * 3600,
      });
      return reply.redirect("/");
    },
  );

  app.delete<{ Params: { id: string } }>("/api/security/sso/:id", async (request) => {
    const a = requireInteractive(request);
    const { rows } = await pool.query<{ has_password: boolean; passkeys: string; sso: string }>(
      `SELECT (u.password_hash IS NOT NULL) AS has_password,
              (SELECT count(*) FROM webauthn_credentials w WHERE w.user_id = u.id)::text AS passkeys,
              (SELECT count(*) FROM sso_identities s WHERE s.user_id = u.id)::text AS sso
         FROM users u WHERE u.id = $1`,
      [a.userId],
    );
    const u = rows[0];
    if (u && !u.has_password && Number(u.passkeys) === 0 && Number(u.sso) <= 1)
      throw badRequest("This is your only way to sign in. Set a password or add a passkey first.");
    const r = await pool.query("DELETE FROM sso_identities WHERE id = $1 AND user_id = $2", [
      request.params.id,
      a.userId,
    ]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });
}
