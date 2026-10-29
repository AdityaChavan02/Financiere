/**
 * Runtime configuration, read once from the environment and validated. The process refuses to start
 * on bad configuration rather than limping along with a default that is unsafe in production.
 */
import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3201),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  /** 32 random bytes, hex or base64. Used to encrypt sensitive fields (identity numbers, etc.). */
  FIELD_ENCRYPTION_KEY: z.string().optional(),
  /**
   * Who may create a household. "first": only the very first person (a private install);
   * "open": anyone can sign up and gets their own household (the hosted product); "closed": nobody.
   */
  REGISTRATION: z.enum(["first", "open", "closed"]).default("first"),
  /** Version label of the terms and privacy notice people accept; bump it when the text changes. */
  NOTICE_VERSION: z.string().trim().min(1).max(40).default("2026-10"),
  /** The product's name as shown to people (screens, authenticator apps, exports). */
  PRODUCT_NAME: z.string().trim().min(1).max(40).default("Financiere"),
  SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Directory for uploaded documents. */
  STORAGE_DIR: z.string().default("./storage"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Set when TLS terminates in front of the API so cookies are marked Secure. */
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** Requests per client per minute across the API (login/import have their own, stricter limits). */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(1_000_000).default(600),
  /** Sign-in attempts per client per minute (password, second step, passkey). */
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(3).max(100_000).default(10),
  /**
   * Wrong passwords allowed for one email within LOGIN_FAILURE_WINDOW_MINUTES, from anywhere. Unlike the per-client
   * limit above, changing address does not reset it.
   */
  LOGIN_FAILURES_PER_ACCOUNT: z.coerce.number().int().min(3).max(100_000).default(10),
  LOGIN_FAILURE_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  /** Folder holding the speech model (moonshine-tiny-onnx). Empty = speech recognition off; the voice pill then offers typing. */
  SPEECH_MODELS_DIR: z.string().default(""),
  /** Max request body in MB (uploads). */
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(50),
  /** OpenAI-compatible chat endpoint for the assistant (Ollama: http://host.docker.internal:11434/v1). Empty = assistant off. */
  LLM_BASE_URL: z.string().default(""),
  LLM_MODEL: z.string().default(""),
  LLM_API_KEY: z.string().default(""),
  /** Longest tool result handed back to the assistant, in characters; longer lists are cut item by item. */
  AGENT_TOOL_OUTPUT_CHARS: z.coerce.number().int().min(1000).max(200_000).default(16_000),
  /** Embedding model (768 numbers per text, for example nomic-embed-text) on the same server. Empty = search by meaning off. */
  EMBEDDING_MODEL: z.string().default(""),
  /** Where exchange rates come from. "off" = only rates you enter; "frankfurter" = ECB rates, currency codes only. */
  FX_PROVIDER: z.enum(["off", "frankfurter"]).default("off"),
  /** The address people use in the browser, e.g. https://money.example.com. Needed for single sign-on and passkeys behind a proxy. */
  PUBLIC_URL: z.string().default(""),
  /** Passkeys bind to a domain name; empty = the host in PUBLIC_URL or the request. */
  WEBAUTHN_RP_ID: z.string().default(""),
  /** OpenID Connect single sign-on. All three of issuer, client id and PUBLIC_URL must be set to switch it on. */
  OIDC_ISSUER: z.string().default(""),
  OIDC_CLIENT_ID: z.string().default(""),
  OIDC_CLIENT_SECRET: z.string().default(""),
  OIDC_NAME: z.string().default(""),
  /** Run the background job worker inside the API process. Set false to run it elsewhere. */
  RUN_WORKER: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${msg}`);
  }
  const cfg = parsed.data;
  if (cfg.NODE_ENV === "production") {
    if (!cfg.FIELD_ENCRYPTION_KEY) throw new Error("FIELD_ENCRYPTION_KEY is required in production");
    if (/dev-only|password|changeme/i.test(cfg.DATABASE_URL)) {
      throw new Error("DATABASE_URL looks like a development credential; refusing to start in production");
    }
  }
  return cfg;
}
