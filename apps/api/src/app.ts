/**
 * Application assembly: plugins, security hooks, error handling, routes.
 * `buildApp` takes its dependencies (config, pool) so tests can build an isolated instance.
 */
import { createHash } from "node:crypto";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { type HouseholdSettings, type Role, resolveSettings } from "@financer/core";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type pg from "pg";
import { buildRegistry } from "./actions/catalog.js";
import type { ActionRegistry } from "./actions/registry.js";
import { type LlmClient, OpenAiCompatibleClient } from "./agent/llm.js";
import type { Config } from "./config.js";
import { type Embedder, HttpEmbedder } from "./embeddings.js";
import { errorHandler, forbidden, unauthorized } from "./errors.js";
import { accountRoutes } from "./routes/accounts.js";
import { actionRoutes } from "./routes/actions.js";
import { recipeRoutes } from "./routes/recipes.js";
import { assistantMemoryRoutes } from "./routes/assistantMemories.js";
import { authRoutes } from "./routes/auth.js";
import { backupRoutes } from "./routes/backup.js";
import { boardRoutes } from "./routes/boards.js";
import { bookRoutes } from "./routes/books.js";
import { budgetRoutes } from "./routes/budgets.js";
import { categoryRoutes } from "./routes/categories.js";
import { documentRoutes } from "./routes/documents.js";
import { exportRoutes } from "./routes/export.js";
import { fxRoutes } from "./routes/fx.js";
import { goalRoutes } from "./routes/goals.js";
import { healthRoutes } from "./routes/health.js";
import { homeRoutes } from "./routes/home.js";
import { importRoutes } from "./routes/importing.js";
import { insightRoutes } from "./routes/insights.js";
import { investmentRoutes } from "./routes/investments.js";
import { ledgerRoutes } from "./routes/ledger.js";
import { memberRoutes } from "./routes/members.js";
import { notificationRoutes } from "./routes/notifications.js";
import { merchantRoutes, tagRoutes, transactionExtraRoutes } from "./routes/organise.js";
import { passkeyRoutes } from "./routes/passkeys.js";
import { peopleRoutes } from "./routes/people.js";
import { planRoutes } from "./routes/plan.js";
import { planTemplateRoutes } from "./routes/planTemplates.js";
import { potRoutes } from "./routes/pots.js";
import { privacyRoutes } from "./routes/privacy.js";
import { recurringRoutes } from "./routes/recurring.js";
import { reportRoutes } from "./routes/reports.js";
import { ruleRoutes } from "./routes/rules.js";
import { scanRoutes } from "./routes/scan.js";
import { securityRoutes } from "./routes/security.js";
import { semanticRoutes } from "./routes/semantic.js";
import { settingsRoutes } from "./routes/settings.js";
import { sharingRoutes } from "./routes/sharing.js";
import { ssoRoutes } from "./routes/sso.js";
import { stagingRoutes } from "./routes/staging.js";
import { statementRealityRoutes } from "./routes/statementRealities.js";
import { suggestRoutes } from "./routes/suggest.js";
import { transactionRoutes } from "./routes/transactions.js";
import { transferRoutes } from "./routes/transfers.js";
import { feedbackRoutes } from "./routes/feedback.js";
import { registerSpeech } from "./speech.js";
import { registerVoiceDiagnostics } from "./voice-diagnostics.js";
import { registerSpeaker } from "./tts/speak.js";
import { registerModelPacks } from "./models/routes.js";
import { type IntentModel, loadIntentModel } from "./agent/intent-model.js";
import { userPreferenceRoutes } from "./routes/userPreferences.js";
import { valuationRoutes } from "./routes/valuations.js";
import { FieldCipher, hashToken } from "./security.js";
import { type BlobStore, LocalBlobStore } from "./storage.js";

export interface AuthContext {
  userId: string;
  householdId: string;
  role: Role;
  name: string;
  email: string;
  currency: string;
  /** The household's rules of thumb (time zone, fiscal year, thresholds), defaults filled in. */
  settings: HouseholdSettings;
  /** How this request was authenticated. API keys cannot touch security settings. */
  via: "session" | "api_key";
  /** For API keys: whether writes are allowed. */
  scope?: "read" | "write";
}

declare module "fastify" {
  interface FastifyInstance {
    pool: pg.Pool;
    config: Config;
    cipher: FieldCipher;
    blobs: BlobStore;
    /** True only inside the Windows app, where the shell hands over a device key (see desktop-remember.ts). */
    desktopEnabled: boolean;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

/** Name of the sign-in cookie. Browsers share cookies across ports, so a second copy of the app on the same host sets its own. */
export const SESSION_COOKIE = process.env.SESSION_COOKIE_NAME || "fl_session";

/** The signed-in user, or a 401. */
export function requireAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) throw unauthorized();
  return request.auth;
}

/** The signed-in user if they hold one of `roles`, else 403. Viewers can read but never write. */
export function requireRole(request: FastifyRequest, ...roles: Role[]): AuthContext {
  const auth = requireAuth(request);
  if (!roles.includes(auth.role)) throw forbidden();
  return auth;
}

/** A person at the keyboard (cookie session), not a script holding an API key. For security settings. */
export function requireInteractive(request: FastifyRequest): AuthContext {
  const a = requireAuth(request);
  if (a.via !== "session") throw forbidden("This needs you to be signed in, not an API key");
  return a;
}

/** Shorthand for "may change data": everyone except viewers. */
export function requireWriter(request: FastifyRequest): AuthContext {
  return requireRole(request, "owner", "admin", "member");
}

export async function buildApp(deps: {
  config: Config;
  pool: pg.Pool;
  /** Override the assistant's model (tests pass a scripted one); `null` switches the assistant off. */
  llm?: LlmClient | null;
  /** Override the embedding model (tests pass a fake one); `null` switches search by meaning off. */
  embedder?: Embedder | null;
  /** Override the decision model (tests pass a fake one); `null` leaves the built-in rules to answer alone. */
  intentModel?: IntentModel | null;
  registry?: ActionRegistry;
  /** Called once for every route as it is registered; lets tests enumerate the API without parsing a printout. */
  onRoute?: (route: { method: string | string[]; url: string }) => void;
  /**
   * Runs the rest of each request inside a scope of the caller's (the desktop engine uses it so its one-session
   * database knows which request holds a transaction). Called first, before any other hook.
   */
  requestScope?: (run: () => void) => void;
}): Promise<FastifyInstance> {
  const { config, pool } = deps;
  const registry = deps.registry ?? buildRegistry();
  const llm: LlmClient | null =
    deps.llm !== undefined
      ? deps.llm
      : config.LLM_BASE_URL && config.LLM_MODEL
        ? new OpenAiCompatibleClient(config.LLM_BASE_URL, config.LLM_MODEL, config.LLM_API_KEY)
        : null;
  const embedder: Embedder | null =
    deps.embedder !== undefined
      ? deps.embedder
      : config.LLM_BASE_URL && config.EMBEDDING_MODEL
        ? new HttpEmbedder(config.LLM_BASE_URL, config.EMBEDDING_MODEL, config.LLM_API_KEY)
        : null;
  const app = Fastify({
    logger:
      config.LOG_LEVEL === "silent"
        ? false
        : {
            level: config.LOG_LEVEL,
            // never write credentials or session cookies to logs
            redact: ["req.headers.cookie", "req.headers.authorization", "res.headers['set-cookie']"],
          },
    // we sit behind exactly one proxy (nginx), which sets X-Forwarded-For to the client address; trust only that hop
    trustProxy: (_address: string, hop: number) => hop === 0,
    bodyLimit: 2 * 1024 * 1024,
    genReqId: (req) =>
      createHash("sha1").update(`${Date.now()}${Math.random()}${req.url}`).digest("hex").slice(0, 12),
  });

  if (deps.requestScope) {
    const scope = deps.requestScope;
    app.addHook("onRequest", (_request, _reply, done) => scope(() => done()));
  }
  app.decorate("pool", pool);
  app.decorate("config", config);
  // production requires a real key (config.ts); development/test fall back to a fixed, clearly non-secret key
  app.decorate("cipher", new FieldCipher(config.FIELD_ENCRYPTION_KEY ?? `${"0".repeat(63)}1`));
  app.decorate("blobs", new LocalBlobStore(config.STORAGE_DIR));
  app.decorate("desktopEnabled", false);
  app.decorateRequest("auth", null);
  if (deps.onRoute) {
    const notify = deps.onRoute;
    app.addHook("onRoute", (r) => notify({ method: r.method, url: r.url }));
  }
  app.setErrorHandler(errorHandler);

  await app.register(helmet, { contentSecurityPolicy: false }); // CSP is set by the web server, which serves the HTML
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: config.RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" });
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

  // --- session cookie or API key -> request.auth ----------------------------------------------
  const AUTH_SELECT = `SELECT u.id AS user_id, u.household_id, u.role, u.name, u.email, h.currency,
                              (SELECT hs.settings FROM household_settings hs WHERE hs.household_id = h.id) AS settings`;
  type AuthRow = {
    user_id: string;
    household_id: string;
    role: Role;
    name: string;
    email: string;
    currency: string;
    settings: unknown;
  };
  const toAuth = (r: AuthRow, via: AuthContext["via"], scope?: "read" | "write"): AuthContext => ({
    userId: r.user_id,
    householdId: r.household_id,
    role: r.role,
    name: r.name,
    email: r.email,
    currency: r.currency.trim(),
    settings: resolveSettings(r.settings),
    via,
    scope,
  });
  app.addHook("onRequest", async (request) => {
    const bearer = /^Bearer\s+(fnc_[A-Za-z0-9_-]{20,})$/.exec(request.headers.authorization ?? "")?.[1];
    if (bearer) {
      const { rows } = await pool.query<AuthRow & { key_id: string; scope: "read" | "write" }>(
        `${AUTH_SELECT}, k.id AS key_id, k.scope
           FROM api_keys k
           JOIN users u ON u.id = k.user_id AND NOT u.disabled
           JOIN households h ON h.id = u.household_id
          WHERE k.token_hash = $1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())`,
        [hashToken(bearer)],
      );
      const r = rows[0];
      if (!r) throw unauthorized("That API key is not valid");
      request.auth = toAuth(r, "api_key", r.scope);
      // fire and forget: a failed timestamp must not fail the request
      void pool.query("UPDATE api_keys SET last_used_at = now() WHERE id = $1", [r.key_id]).catch(() => {});
      return;
    }
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    const { rows } = await pool.query<AuthRow>(
      `${AUTH_SELECT}
         FROM sessions s
         JOIN users u ON u.id = s.user_id AND NOT u.disabled
         JOIN households h ON h.id = u.household_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)],
    );
    const r = rows[0];
    if (r) request.auth = toAuth(r, "session");
  });

  // a read-only key can never change anything, whatever the route
  app.addHook("onRequest", async (request) => {
    const a = request.auth;
    if (a?.via === "api_key" && a.scope === "read") {
      const m = request.method;
      // action runs are re-issued as ordinary requests with the same key, which this hook checks again
      const isActionRun =
        m === "POST" && /^\/api\/actions\/[^/]+\/run$/.test(request.url.split("?")[0] ?? "");
      if (m !== "GET" && m !== "HEAD" && m !== "OPTIONS" && !isActionRun)
        throw forbidden("This API key is read-only");
    }
  });

  // --- CSRF: state-changing requests must carry a header a cross-site form cannot set -----------
  app.addHook("onRequest", async (request) => {
    const method = request.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
    // a bearer key is not sent by the browser on its own, so it cannot be forged cross-site
    if (request.auth?.via === "api_key") return;
    if (request.headers["x-financer-csrf"] !== "1") {
      throw forbidden("Missing CSRF header");
    }
  });

  await app.register(healthRoutes, { prefix: "/api" });
  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(settingsRoutes, { prefix: "/api/settings" });
  await app.register(userPreferenceRoutes, { prefix: "/api/user-preferences" });
  await app.register(feedbackRoutes, { prefix: "/api/feedback" });
  registerSpeech(app, { modelsDir: config.SPEECH_MODELS_DIR });
  registerVoiceDiagnostics(app, { storageDir: config.STORAGE_DIR });
  registerSpeaker(app, { modelsDir: config.SPEECH_MODELS_DIR });
  registerModelPacks(app, { modelsDir: config.SPEECH_MODELS_DIR, requireSignIn: (request) => void requireWriter(request) });
  // the decision model is looked for on each question until it is found, so downloading it in Settings works without a restart
  let foundIntentModel: IntentModel | null = deps.intentModel !== undefined ? deps.intentModel : loadIntentModel(config.SPEECH_MODELS_DIR);
  const intentModel = (): IntentModel | null => {
    if (!foundIntentModel && deps.intentModel === undefined) foundIntentModel = loadIntentModel(config.SPEECH_MODELS_DIR);
    return foundIntentModel;
  };
  // read one sentence shortly after start so the first real question does not pay for loading the model
  if (foundIntentModel && config.NODE_ENV !== "test")
    app.addHook("onReady", async () => {
      setTimeout(() => void intentModel()?.rank("what is my balance"), 5000).unref();
    });
  await app.register(assistantMemoryRoutes(embedder), { prefix: "/api/assistant/memories" });
  await app.register(privacyRoutes, { prefix: "/api/privacy" });
  await app.register(securityRoutes, { prefix: "/api/security" });
  await app.register(memberRoutes, { prefix: "/api/members" });
  await app.register(passkeyRoutes);
  await app.register(ssoRoutes);
  await app.register(accountRoutes, { prefix: "/api/accounts" });
  await app.register(valuationRoutes, { prefix: "/api/accounts" });
  await app.register(sharingRoutes, { prefix: "/api/accounts" });
  await app.register(fxRoutes, { prefix: "/api/exchange-rates" });
  await app.register(goalRoutes, { prefix: "/api/goals" });
  await app.register(investmentRoutes);
  await app.register(recurringRoutes, { prefix: "/api/recurring" });
  await app.register(transferRoutes, { prefix: "/api/transfers" });
  await app.register(categoryRoutes, { prefix: "/api/categories" });
  await app.register(transactionRoutes, { prefix: "/api/transactions" });
  await app.register(transactionExtraRoutes, { prefix: "/api/transactions" });
  await app.register(tagRoutes, { prefix: "/api/tags" });
  await app.register(merchantRoutes, { prefix: "/api/merchants" });
  await app.register(ruleRoutes, { prefix: "/api/rules" });
  await app.register(budgetRoutes, { prefix: "/api/budgets" });
  await app.register(reportRoutes, { prefix: "/api/reports" });
  await app.register(importRoutes, { prefix: "/api/import" });
  await app.register(stagingRoutes, { prefix: "/api/import" });
  await app.register(exportRoutes, { prefix: "/api/export" });
  await app.register(backupRoutes);
  await app.register(notificationRoutes);
  await app.register(homeRoutes);
  await app.register(ledgerRoutes);
  await app.register(boardRoutes);
  await app.register(suggestRoutes);
  await app.register(potRoutes);
  await app.register(planRoutes);
  await app.register(planTemplateRoutes);
  await app.register(statementRealityRoutes);
  await app.register(scanRoutes);
  await app.register(insightRoutes);
  await app.register(semanticRoutes(embedder));
  await app.register(peopleRoutes, { prefix: "/api/people" });
  await app.register(documentRoutes, { prefix: "/api/documents" });
  await app.register(bookRoutes, { prefix: "/api/businesses" });
  await app.register(actionRoutes(registry, llm, embedder, intentModel), { prefix: "/api" });
  await app.register(recipeRoutes(registry), { prefix: "/api/recipes" });

  return app;
}
