/**
 * Application assembly: plugins, security hooks, error handling, routes.
 * `buildApp` takes its dependencies (config, pool) so tests can build an isolated instance.
 */
import { createHash } from "node:crypto";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import type { Role } from "@financer/core";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type pg from "pg";
import { buildRegistry } from "./actions/catalog.js";
import type { ActionRegistry } from "./actions/registry.js";
import { type LlmClient, OpenAiCompatibleClient } from "./agent/llm.js";
import type { Config } from "./config.js";
import { errorHandler, forbidden, unauthorized } from "./errors.js";
import { accountRoutes } from "./routes/accounts.js";
import { actionRoutes } from "./routes/actions.js";
import { authRoutes } from "./routes/auth.js";
import { backupRoutes } from "./routes/backup.js";
import { bookRoutes } from "./routes/books.js";
import { budgetRoutes } from "./routes/budgets.js";
import { categoryRoutes } from "./routes/categories.js";
import { documentRoutes } from "./routes/documents.js";
import { exportRoutes } from "./routes/export.js";
import { fxRoutes } from "./routes/fx.js";
import { goalRoutes } from "./routes/goals.js";
import { healthRoutes } from "./routes/health.js";
import { importRoutes } from "./routes/importing.js";
import { investmentRoutes } from "./routes/investments.js";
import { merchantRoutes, tagRoutes, transactionExtraRoutes } from "./routes/organise.js";
import { peopleRoutes } from "./routes/people.js";
import { recurringRoutes } from "./routes/recurring.js";
import { reportRoutes } from "./routes/reports.js";
import { ruleRoutes } from "./routes/rules.js";
import { stagingRoutes } from "./routes/staging.js";
import { transactionRoutes } from "./routes/transactions.js";
import { transferRoutes } from "./routes/transfers.js";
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
}

declare module "fastify" {
  interface FastifyInstance {
    pool: pg.Pool;
    config: Config;
    cipher: FieldCipher;
    blobs: BlobStore;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

export const SESSION_COOKIE = "fl_session";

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

/** Shorthand for "may change data": everyone except viewers. */
export function requireWriter(request: FastifyRequest): AuthContext {
  return requireRole(request, "owner", "admin", "member");
}

export async function buildApp(deps: {
  config: Config;
  pool: pg.Pool;
  /** Override the assistant's model (tests pass a scripted one); `null` switches the assistant off. */
  llm?: LlmClient | null;
  registry?: ActionRegistry;
}): Promise<FastifyInstance> {
  const { config, pool } = deps;
  const registry = deps.registry ?? buildRegistry();
  const llm: LlmClient | null =
    deps.llm !== undefined
      ? deps.llm
      : config.LLM_BASE_URL && config.LLM_MODEL
        ? new OpenAiCompatibleClient(config.LLM_BASE_URL, config.LLM_MODEL, config.LLM_API_KEY)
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
    trustProxy: true, // we sit behind nginx; client IPs come from X-Forwarded-For
    bodyLimit: 2 * 1024 * 1024,
    genReqId: (req) =>
      createHash("sha1").update(`${Date.now()}${Math.random()}${req.url}`).digest("hex").slice(0, 12),
  });

  app.decorate("pool", pool);
  app.decorate("config", config);
  // production requires a real key (config.ts); development/test fall back to a fixed, clearly non-secret key
  app.decorate("cipher", new FieldCipher(config.FIELD_ENCRYPTION_KEY ?? `${"0".repeat(63)}1`));
  app.decorate("blobs", new LocalBlobStore(config.STORAGE_DIR));
  app.decorateRequest("auth", null);
  app.setErrorHandler(errorHandler);

  await app.register(helmet, { contentSecurityPolicy: false }); // CSP is set by the web server, which serves the HTML
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: config.RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" });
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

  // --- session -> request.auth ---------------------------------------------------------------
  app.addHook("onRequest", async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    const { rows } = await pool.query<{
      user_id: string;
      household_id: string;
      role: Role;
      name: string;
      email: string;
      currency: string;
    }>(
      `SELECT u.id AS user_id, u.household_id, u.role, u.name, u.email, h.currency
         FROM sessions s
         JOIN users u ON u.id = s.user_id AND NOT u.disabled
         JOIN households h ON h.id = u.household_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)],
    );
    const r = rows[0];
    if (r) {
      request.auth = {
        userId: r.user_id,
        householdId: r.household_id,
        role: r.role,
        name: r.name,
        email: r.email,
        currency: r.currency.trim(),
      };
    }
  });

  // --- CSRF: state-changing requests must carry a header a cross-site form cannot set -----------
  app.addHook("onRequest", async (request) => {
    const method = request.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
    if (request.headers["x-financer-csrf"] !== "1") {
      throw forbidden("Missing CSRF header");
    }
  });

  await app.register(healthRoutes, { prefix: "/api" });
  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(accountRoutes, { prefix: "/api/accounts" });
  await app.register(valuationRoutes, { prefix: "/api/accounts" });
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
  await app.register(peopleRoutes, { prefix: "/api/people" });
  await app.register(documentRoutes, { prefix: "/api/documents" });
  await app.register(bookRoutes, { prefix: "/api/businesses" });
  await app.register(actionRoutes(registry, llm), { prefix: "/api" });

  return app;
}
