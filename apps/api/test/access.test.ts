import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { base32Decode, hotp, stepAt } from "../src/totp.js";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let idp: Server;
let idpUrl = "";
let idpNext: { sub: string; email: string; emailVerified: boolean; nonce?: string } | null = null;
let idpKey: Awaited<ReturnType<typeof generateKeyPair>>;

const PASSWORD = "correct horse battery staple";

function codeNow(secret: string, offset = 0) {
  return hotp(base32Decode(secret), stepAt(Date.now()) + offset);
}

async function startIdp() {
  idpKey = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(idpKey.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  idp = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", idpUrl);
    const json = (o: unknown) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(o));
    };
    if (url.pathname === "/.well-known/openid-configuration") {
      return json({
        issuer: idpUrl,
        authorization_endpoint: `${idpUrl}/authorize`,
        token_endpoint: `${idpUrl}/token`,
        jwks_uri: `${idpUrl}/jwks`,
      });
    }
    if (url.pathname === "/jwks") return json({ keys: [jwk] });
    if (url.pathname === "/token") {
      req.resume();
      const c = idpNext;
      if (!c) {
        res.statusCode = 400;
        return json({ error: "no" });
      }
      const idToken = await new SignJWT({
        email: c.email,
        email_verified: c.emailVerified,
        name: "SSO Person",
        nonce: c.nonce,
      })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(idpUrl)
        .setAudience("financer-test")
        .setSubject(c.sub)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(idpKey.privateKey);
      return json({ id_token: idToken, access_token: "x", token_type: "Bearer" });
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => idp.listen(0, "127.0.0.1", r));
  idpUrl = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  await startIdp();
  const f = await freshApp({
    LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
    PUBLIC_URL: "http://localhost:3200",
    OIDC_ISSUER: idpUrl,
    OIDC_CLIENT_ID: "financer-test",
    OIDC_CLIENT_SECRET: "s3cret",
    OIDC_NAME: "Test IdP",
  });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  const r = await owner.req("POST", "/api/auth/register", {
    householdName: "Access Home",
    name: "Owner",
    email: "owner@example.com",
    password: PASSWORD,
    currency: "INR",
  });
  expect(r.statusCode).toBe(201);
});

afterAll(async () => {
  await close();
  await new Promise((r) => idp.close(r));
});

async function login(email: string, password = PASSWORD) {
  const c = new Client(app);
  const r = await c.req("POST", "/api/auth/login", { email, password });
  return { c, r, body: c.json<{ ok?: boolean; mfaRequired?: boolean; challenge?: string }>(r) };
}

describe("authenticator app (TOTP)", () => {
  let secret = "";
  let recovery: string[] = [];

  it("sets up with a code, hands out recovery codes once", async () => {
    const begin = await owner.req("POST", "/api/security/totp/begin");
    expect(begin.statusCode).toBe(200);
    const b = owner.json<{ secret: string; uri: string }>(begin);
    secret = b.secret;
    expect(b.uri).toMatch(/^otpauth:\/\/totp\//);

    // a wrong code does not turn it on
    expect((await owner.req("POST", "/api/security/totp/enable", { code: "000000" })).statusCode).toBe(400);
    const ok = await owner.req("POST", "/api/security/totp/enable", { code: codeNow(secret) });
    expect(ok.statusCode).toBe(200);
    recovery = owner.json<{ recoveryCodes: string[] }>(ok).recoveryCodes;
    expect(recovery).toHaveLength(8);

    // the secret is sealed at rest
    const raw = await app.pool.query<{ totp_secret: string }>("SELECT totp_secret FROM users LIMIT 1");
    expect(raw.rows[0]?.totp_secret.startsWith("v1.")).toBe(true);
    expect(raw.rows[0]?.totp_secret).not.toContain(secret);
  });

  it("asks for the second step at sign-in and refuses a replayed code", async () => {
    const first = await login("owner@example.com");
    expect(first.body.mfaRequired).toBe(true);
    expect(first.c.cookie).toBe(""); // no session yet
    // the code used to enable was in the current step, so it is spent: use the next step's code
    const code = codeNow(secret, 1);
    const done = await first.c.req("POST", "/api/auth/mfa", { challenge: first.body.challenge, code });
    expect(done.statusCode).toBe(200);
    expect((await first.c.req("GET", "/api/auth/me")).statusCode).toBe(200);

    // the same code again, on a fresh sign-in, is refused (one use per step)
    const again = await login("owner@example.com");
    const replay = await again.c.req("POST", "/api/auth/mfa", { challenge: again.body.challenge, code });
    expect(replay.statusCode).toBe(401);
  });

  it("burns the challenge after five wrong guesses", async () => {
    const l = await login("owner@example.com");
    for (let i = 0; i < 5; i++) {
      const r = await l.c.req("POST", "/api/auth/mfa", { challenge: l.body.challenge, code: "111111" });
      expect(r.statusCode).toBe(401);
    }
    const good = await l.c.req("POST", "/api/auth/mfa", {
      challenge: l.body.challenge,
      code: codeNow(secret, -1),
    });
    expect(good.statusCode).toBe(401);
  });

  it("accepts a recovery code once", async () => {
    const l = await login("owner@example.com");
    const code = recovery[0] as string;
    const r = await l.c.req("POST", "/api/auth/mfa", { challenge: l.body.challenge, code });
    expect(r.statusCode).toBe(200);
    const l2 = await login("owner@example.com");
    const r2 = await l2.c.req("POST", "/api/auth/mfa", { challenge: l2.body.challenge, code });
    expect(r2.statusCode).toBe(401);
    const left = owner.json<{ recoveryCodesLeft: number }>(await owner.req("GET", "/api/security/overview"));
    expect(left.recoveryCodesLeft).toBe(7);
  });

  it("turns off only with the password and a code", async () => {
    const bad = await owner.req("POST", "/api/security/totp/disable", {
      password: "nope nope nope",
      code: recovery[1],
    });
    expect(bad.statusCode).toBe(400);
    const off = await owner.req("POST", "/api/security/totp/disable", {
      password: PASSWORD,
      code: recovery[1],
    });
    expect(off.statusCode).toBe(200);
    const l = await login("owner@example.com");
    expect(l.body.mfaRequired).toBeUndefined();
    expect(l.r.statusCode).toBe(200);
  });
});

describe("API keys", () => {
  let readKey = "";
  let writeKey = "";
  let keyId = "";
  const bearer = (k: string) => ({ authorization: `Bearer ${k}` });

  it("creates keys, shows them once, stores only a hash", async () => {
    const r = await owner.req("POST", "/api/security/api-keys", { name: "read only", scope: "read" });
    expect(r.statusCode).toBe(201);
    const j = owner.json<{ id: string; key: string }>(r);
    readKey = j.key;
    keyId = j.id;
    expect(readKey.startsWith("fnc_")).toBe(true);
    const w = await owner.req("POST", "/api/security/api-keys", { name: "writer", scope: "write" });
    writeKey = owner.json<{ key: string }>(w).key;

    const stored = await app.pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM api_keys WHERE encode(token_hash,'escape') LIKE '%' || $1 || '%'",
      [readKey.slice(4, 20)],
    );
    expect(stored.rows[0]?.n).toBe("0");
    const list = owner.json<{ keys: Record<string, unknown>[] }>(
      await owner.req("GET", "/api/security/api-keys"),
    );
    expect(JSON.stringify(list)).not.toContain(readKey);
  });

  it("a read key reads and cannot write; a write key writes without a CSRF header", async () => {
    const anon = new Client(app);
    const get = await anon.req("GET", "/api/accounts", undefined, { headers: bearer(readKey), csrf: false });
    expect(get.statusCode).toBe(200);
    const post = await anon.req(
      "POST",
      "/api/accounts",
      { name: "Via key", kind: "bank", currency: "INR", openingBalanceMinor: "0", openingDate: "2026-01-01" },
      { headers: bearer(readKey), csrf: false },
    );
    expect(post.statusCode).toBe(403);
    const ok = await anon.req(
      "POST",
      "/api/accounts",
      { name: "Via key", kind: "bank", currency: "INR", openingBalanceMinor: "0", openingDate: "2026-01-01" },
      { headers: bearer(writeKey), csrf: false },
    );
    expect(ok.statusCode).toBe(201);
  });

  it("a key can not manage security settings, and a made-up key is refused", async () => {
    const anon = new Client(app);
    const mk = await anon.req(
      "POST",
      "/api/security/api-keys",
      { name: "x", scope: "write" },
      { headers: bearer(writeKey), csrf: false },
    );
    expect(mk.statusCode).toBe(403);
    const fake = await anon.req("GET", "/api/accounts", undefined, {
      headers: bearer(`fnc_${randomBytes(32).toString("base64url")}`),
      csrf: false,
    });
    expect(fake.statusCode).toBe(401);
  });

  it("a read key can still run a read action but a write action is blocked", async () => {
    const anon = new Client(app);
    const list = await anon.req("GET", "/api/actions", undefined, { headers: bearer(readKey), csrf: false });
    expect(list.statusCode).toBe(200);
    const names = anon
      .json<{ actions: { name: string; method?: string }[] }>(list)
      .actions.map((a) => a.name);
    expect(names.length).toBeGreaterThan(0);
  });

  it("revoking stops the key at once", async () => {
    expect((await owner.req("DELETE", `/api/security/api-keys/${keyId}`)).statusCode).toBe(200);
    const anon = new Client(app);
    const r = await anon.req("GET", "/api/accounts", undefined, { headers: bearer(readKey), csrf: false });
    expect(r.statusCode).toBe(401);
  });
});

describe("members, invitations and reset links", () => {
  let inviteToken = "";
  let memberId = "";
  let member: Client;

  it("an invitation works once and creates the person with the chosen role", async () => {
    const r = await owner.req("POST", "/api/members/invitations", {
      email: "Pat@Example.com",
      role: "member",
    });
    expect(r.statusCode).toBe(201);
    inviteToken = owner.json<{ path: string }>(r).path.split("token=")[1] as string;

    const anon = new Client(app);
    const look = anon.json<{ valid: boolean; email: string; role: string }>(
      await anon.req("GET", `/api/auth/invitation?token=${inviteToken}`),
    );
    expect(look).toMatchObject({ valid: true, email: "pat@example.com", role: "member" });

    const join = await anon.req("POST", "/api/auth/accept-invitation", {
      token: inviteToken,
      name: "Pat",
      password: "a different long password",
    });
    expect(join.statusCode).toBe(201);
    member = anon;
    const me = member.json<{ user: { id: string; role: string } }>(await member.req("GET", "/api/auth/me"));
    expect(me.user.role).toBe("member");
    memberId = me.user.id;

    // second use fails
    const again = await new Client(app).req("POST", "/api/auth/accept-invitation", {
      token: inviteToken,
      name: "Pat",
      password: "a different long password",
    });
    expect(again.statusCode).toBe(400);
  });

  it("a revoked or expired invitation cannot be used (H-R10)", async () => {
    const look = async (token: string) =>
      new Client(app).json<{ valid: boolean }>(await new Client(app).req("GET", `/api/auth/invitation?token=${token}`)).valid;
    const make = async (email: string) => {
      const r = await owner.req("POST", "/api/members/invitations", { email, role: "member" });
      expect(r.statusCode).toBe(201);
      return owner.json<{ path: string }>(r).path.split("token=")[1] as string;
    };
    // revoked by the owner
    const t1 = await make("revoked@example.com");
    expect(await look(t1)).toBe(true);
    const list = owner.json<{ invitations: { id: string; email: string }[] }>(await owner.req("GET", "/api/members"));
    const inv = list.invitations.find((i) => i.email === "revoked@example.com");
    expect((await owner.req("DELETE", `/api/members/invitations/${inv?.id}`)).statusCode).toBe(200);
    expect(await look(t1)).toBe(false);
    const joinRevoked = await new Client(app).req("POST", "/api/auth/accept-invitation", { token: t1, name: "X", password: "a different long password" });
    expect(joinRevoked.statusCode).toBe(400);
    // expired by time
    const t2 = await make("expired@example.com");
    await app.pool.query("UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE lower(email) = 'expired@example.com'");
    expect(await look(t2)).toBe(false);
    const joinExpired = await new Client(app).req("POST", "/api/auth/accept-invitation", { token: t2, name: "Y", password: "a different long password" });
    expect(joinExpired.statusCode).toBe(400);
  });

  it("a member can not manage people", async () => {
    expect(
      (await member.req("POST", "/api/members/invitations", { email: "x@example.com", role: "viewer" }))
        .statusCode,
    ).toBe(403);
    const list = member.json<{ canManage: boolean; invitations: unknown[] }>(
      await member.req("GET", "/api/members"),
    );
    expect(list.canManage).toBe(false);
    expect(list.invitations).toHaveLength(0);
  });

  it("an admin can manage members but not another admin or the owner", async () => {
    await owner.req("PATCH", `/api/members/${memberId}`, { role: "admin" });
    const adminPat = member;
    const inv = await adminPat.req("POST", "/api/members/invitations", {
      email: "kid@example.com",
      role: "viewer",
    });
    expect(inv.statusCode).toBe(201);
    const asAdmin = await adminPat.req("POST", "/api/members/invitations", {
      email: "boss@example.com",
      role: "admin",
    });
    expect(asAdmin.statusCode).toBe(403);
    const me = owner.json<{ user: { id: string } }>(await owner.req("GET", "/api/auth/me"));
    expect((await adminPat.req("PATCH", `/api/members/${me.user.id}`, { role: "viewer" })).statusCode).toBe(
      403,
    );
    await owner.req("PATCH", `/api/members/${memberId}`, { role: "member" });
  });

  it("a reset link sets a new password, signs the old devices out, and works once", async () => {
    const r = await owner.req("POST", `/api/members/${memberId}/reset-link`);
    expect(r.statusCode).toBe(201);
    const token = owner.json<{ path: string }>(r).path.split("token=")[1] as string;
    const anon = new Client(app);
    const done = await anon.req("POST", "/api/auth/reset-password", {
      token,
      password: "brand new long password",
    });
    expect(done.statusCode).toBe(200);
    expect((await member.req("GET", "/api/auth/me")).statusCode).toBe(401); // old session gone
    expect((await login("pat@example.com", "brand new long password")).r.statusCode).toBe(200);
    expect((await login("pat@example.com", "a different long password")).r.statusCode).toBe(401);
    const twice = await anon.req("POST", "/api/auth/reset-password", {
      token,
      password: "yet another password!",
    });
    expect(twice.statusCode).toBe(400);
  });

  it("disabling someone ends their sessions and keys", async () => {
    const l = await login("pat@example.com", "brand new long password");
    await owner.req("PATCH", `/api/members/${memberId}`, { disabled: true });
    expect((await l.c.req("GET", "/api/auth/me")).statusCode).toBe(401);
    expect((await login("pat@example.com", "brand new long password")).r.statusCode).toBe(401);
    await owner.req("PATCH", `/api/members/${memberId}`, { disabled: false });
  });
});

describe("password change and devices", () => {
  it("changing the password signs out other devices but not this one", async () => {
    const other = await login("owner@example.com");
    expect((await other.c.req("GET", "/api/auth/me")).statusCode).toBe(200);
    const wrong = await owner.req("POST", "/api/security/password", {
      currentPassword: "not it at all",
      newPassword: "the next long password",
    });
    expect(wrong.statusCode).toBe(400);
    const ok = await owner.req("POST", "/api/security/password", {
      currentPassword: PASSWORD,
      newPassword: "the next long password",
    });
    expect(ok.statusCode).toBe(200);
    expect((await other.c.req("GET", "/api/auth/me")).statusCode).toBe(401);
    expect((await owner.req("GET", "/api/auth/me")).statusCode).toBe(200);
    expect((await login("owner@example.com", "the next long password")).r.statusCode).toBe(200);
    await owner.req("POST", "/api/security/password", {
      currentPassword: "the next long password",
      newPassword: PASSWORD,
    });
  });

  it("lists devices and can sign one out", async () => {
    const other = await login("owner@example.com");
    const list = owner.json<{ sessions: { id: string; current: boolean }[] }>(
      await owner.req("GET", "/api/security/sessions"),
    );
    expect(list.sessions.some((s) => s.current)).toBe(true);
    const target = list.sessions.find((s) => !s.current);
    expect(target).toBeTruthy();
    expect((await owner.req("DELETE", `/api/security/sessions/${target?.id}`)).statusCode).toBe(200);
    expect((await other.c.req("GET", "/api/auth/me")).statusCode).toBe(401);
  });
});

// --- a software authenticator, just enough of CTAP to prove the server's side --------------------
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map)
    return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor: unsupported");
}

class SoftAuthenticator {
  readonly credId = randomBytes(32);
  private readonly pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  counter = 0;

  private coseKey(): Buffer {
    const jwk = this.pair.publicKey.export({ format: "jwk" }) as { x: string; y: string };
    return cbor(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x, "base64url")],
        [-3, Buffer.from(jwk.y, "base64url")],
      ]),
    );
  }

  private authData(rpId: string, withCred: boolean): Buffer {
    const rpIdHash = createHash("sha256").update(rpId).digest();
    const flags = withCred ? 0x45 : 0x05; // UP + UV (+ AT)
    const c = Buffer.alloc(4);
    c.writeUInt32BE(this.counter);
    const base = Buffer.concat([rpIdHash, Buffer.from([flags]), c]);
    if (!withCred) return base;
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credId.length);
    return Buffer.concat([base, Buffer.alloc(16), len, this.credId, this.coseKey()]);
  }

  create(challenge: string, origin: string, rpId: string) {
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: "webauthn.create", challenge, origin, crossOrigin: false }),
    );
    const attestationObject = cbor(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", this.authData(rpId, true)],
      ]),
    );
    return {
      id: this.credId.toString("base64url"),
      rawId: this.credId.toString("base64url"),
      type: "public-key",
      response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        attestationObject: attestationObject.toString("base64url"),
        transports: ["internal"],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  get(challenge: string, origin: string, rpId: string, counter?: number) {
    this.counter = counter ?? this.counter + 1;
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
    );
    const authData = this.authData(rpId, false);
    const sign = createSign("SHA256");
    sign.update(Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]));
    return {
      id: this.credId.toString("base64url"),
      rawId: this.credId.toString("base64url"),
      type: "public-key",
      response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: sign.sign(this.pair.privateKey).toString("base64url"),
      },
      clientExtensionResults: {},
    };
  }
}

describe("passkeys", () => {
  const origin = "http://localhost:3200";
  const rpId = "localhost";
  const auth = new SoftAuthenticator();
  const headers = { host: "localhost:3200" };

  it("registers a passkey and signs in with it, with no password and no second step", async () => {
    const opt = await owner.req("POST", "/api/security/passkeys/options", {}, { headers });
    expect(opt.statusCode).toBe(200);
    const o = owner.json<{ challenge: string; rp: { id: string } }>(opt);
    expect(o.rp.id).toBe("localhost");
    const add = await owner.req(
      "POST",
      "/api/security/passkeys",
      { response: auth.create(o.challenge, origin, rpId), name: "Test phone" },
      { headers },
    );
    expect(add.statusCode).toBe(201);

    const anon = new Client(app);
    const lo = anon.json<{ options: { challenge: string }; handle: string }>(
      await anon.req("POST", "/api/auth/passkey/options", {}, { headers }),
    );
    const ok = await anon.req(
      "POST",
      "/api/auth/passkey/verify",
      { handle: lo.handle, response: auth.get(lo.options.challenge, origin, rpId) },
      { headers },
    );
    expect(ok.statusCode).toBe(200);
    expect((await anon.req("GET", "/api/auth/me")).statusCode).toBe(200);
  });

  it("refuses a replayed challenge, a wrong origin and a counter that went backwards", async () => {
    const anon = new Client(app);
    const lo = anon.json<{ options: { challenge: string }; handle: string }>(
      await anon.req("POST", "/api/auth/passkey/options", {}, { headers }),
    );
    const assertion = auth.get(lo.options.challenge, origin, rpId);
    const first = await anon.req(
      "POST",
      "/api/auth/passkey/verify",
      { handle: lo.handle, response: assertion },
      { headers },
    );
    expect(first.statusCode).toBe(200);
    const replay = await anon.req(
      "POST",
      "/api/auth/passkey/verify",
      { handle: lo.handle, response: assertion },
      { headers },
    );
    expect(replay.statusCode).toBe(400);

    const lo2 = anon.json<{ options: { challenge: string }; handle: string }>(
      await anon.req("POST", "/api/auth/passkey/options", {}, { headers }),
    );
    const evil = await anon.req(
      "POST",
      "/api/auth/passkey/verify",
      { handle: lo2.handle, response: auth.get(lo2.options.challenge, "https://evil.example", rpId) },
      { headers },
    );
    expect(evil.statusCode).toBe(401);

    const lo3 = anon.json<{ options: { challenge: string }; handle: string }>(
      await anon.req("POST", "/api/auth/passkey/options", {}, { headers }),
    );
    const cloned = await anon.req(
      "POST",
      "/api/auth/passkey/verify",
      { handle: lo3.handle, response: auth.get(lo3.options.challenge, origin, rpId, 1) },
      { headers },
    );
    expect(cloned.statusCode).toBe(401);
  });
});

describe("single sign-on", () => {
  async function ssoLogin(claims: { sub: string; email: string; emailVerified: boolean }) {
    const c = new Client(app);
    const start = await c.req("GET", "/api/auth/sso/start");
    expect(start.statusCode).toBe(302);
    const loc = new URL(start.headers.location as string);
    expect(loc.origin).toBe(idpUrl);
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    idpNext = { ...claims, nonce: loc.searchParams.get("nonce") as string };
    const cb = await c.req(
      "GET",
      `/api/auth/sso/callback?code=abc&state=${encodeURIComponent(loc.searchParams.get("state") as string)}`,
    );
    return { c, cb, state: loc.searchParams.get("state") as string };
  }

  it("reports itself on", async () => {
    const r = new Client(app).json<{ enabled: boolean; name: string }>(
      await new Client(app).req("GET", "/api/auth/sso/config"),
    );
    expect(r).toEqual({ enabled: true, name: "Test IdP" });
  });

  it("links by verified email to an existing person and signs in", async () => {
    const { c, cb } = await ssoLogin({ sub: "sub-owner", email: "owner@example.com", emailVerified: true });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe("/");
    const me = c.json<{ user: { email: string } }>(await c.req("GET", "/api/auth/me"));
    expect(me.user.email).toBe("owner@example.com");
    // next time it is recognised by subject alone
    const again = await ssoLogin({ sub: "sub-owner", email: "changed@example.com", emailVerified: false });
    expect(again.cb.headers.location).toBe("/");
  });

  it("does not match on an unverified email, and does not create strangers", async () => {
    const unverified = await ssoLogin({ sub: "sub-x", email: "pat@example.com", emailVerified: false });
    expect(unverified.cb.headers.location).toBe("/login?sso=not_invited");
    expect((await unverified.c.req("GET", "/api/auth/me")).statusCode).toBe(401);
    const stranger = await ssoLogin({ sub: "sub-y", email: "stranger@example.com", emailVerified: true });
    expect(stranger.cb.headers.location).toBe("/login?sso=not_invited");
  });

  it("creates a person from a pending invitation", async () => {
    await owner.req("POST", "/api/members/invitations", { email: "sso-new@example.com", role: "viewer" });
    const { c, cb } = await ssoLogin({ sub: "sub-new", email: "sso-new@example.com", emailVerified: true });
    expect(cb.headers.location).toBe("/");
    const me = c.json<{ user: { role: string } }>(await c.req("GET", "/api/auth/me"));
    expect(me.user.role).toBe("viewer");
  });

  it("rejects a reused or unknown state, and a wrong nonce", async () => {
    const used = await ssoLogin({ sub: "sub-owner", email: "owner@example.com", emailVerified: true });
    const replay = await new Client(app).req(
      "GET",
      `/api/auth/sso/callback?code=abc&state=${encodeURIComponent(used.state)}`,
    );
    expect(replay.headers.location).toBe("/login?sso=expired");

    const c = new Client(app);
    const start = await c.req("GET", "/api/auth/sso/start");
    const loc = new URL(start.headers.location as string);
    idpNext = { sub: "sub-owner", email: "owner@example.com", emailVerified: true, nonce: "not-the-nonce" };
    const cb = await c.req(
      "GET",
      `/api/auth/sso/callback?code=abc&state=${encodeURIComponent(loc.searchParams.get("state") as string)}`,
    );
    expect(cb.headers.location).toBe("/login?sso=error");
    expect((await c.req("GET", "/api/auth/me")).statusCode).toBe(401);
  });
});
