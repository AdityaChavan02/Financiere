import type { IntentModel } from "../src/agent/intent-model.js";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import type { LlmClient } from "../src/agent/llm.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createPool, migrate } from "../src/db.js";

export async function freshApp(
  overrides: Record<string, string> = {},
  extra: { llm?: LlmClient | null; intentModel?: IntentModel | null } = {},
): Promise<{ app: FastifyInstance; close: () => Promise<void> }> {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    ...overrides,
  } as NodeJS.ProcessEnv);
  // TEST_DB=pglite runs the same tests on the desktop app's database (PGlite, through its one-session pool)
  if (process.env.TEST_DB === "pglite") return freshPgliteApp(config, extra);
  const pool = createPool(config.DATABASE_URL);
  // every test file starts from an empty database with the real migrations applied
  await pool.query("DROP SCHEMA public CASCADE");
  await pool.query("CREATE SCHEMA public");
  await migrate(pool);
  const app = await buildApp({ config, pool, llm: extra.llm, intentModel: extra.intentModel });
  return {
    app,
    close: async () => {
      await app.close();
      await pool.end();
    },
  };
}

async function freshPgliteApp(
  config: ReturnType<typeof loadConfig>,
  extra: { llm?: LlmClient | null; intentModel?: IntentModel | null },
): Promise<{ app: FastifyInstance; close: () => Promise<void> }> {
  // loaded by path at run time, so the server build never needs the desktop app's packages
  const desktop = (file: string) => new URL(`../../desktop/engine/${file}`, import.meta.url).href;
  const { memoryDatabase } = (await import(desktop("memory-db.ts"))) as {
    memoryDatabase: (dir: string) => Promise<{ close: () => Promise<void> }>;
  };
  const { pglitePool, requestScope } = (await import(desktop("pglite-pool.ts"))) as {
    pglitePool: (db: unknown) => unknown;
    requestScope: { run: <T>(store: { id: number }, fn: () => T) => T };
  };
  const db = await memoryDatabase(fileURLToPath(new URL("../migrations", import.meta.url)));
  const pool = pglitePool(db);
  let id = 1;
  const app = await buildApp({
    config,
    pool: pool as never,
    llm: extra.llm,
    intentModel: extra.intentModel,
    requestScope: (run) => requestScope.run({ id: id++ }, run),
  });
  return {
    app,
    close: async () => {
      await app.close();
      await db.close();
    },
  };
}

/** A tiny cookie-aware client over fastify.inject. */
export class Client {
  cookie = "";
  constructor(private readonly app: FastifyInstance) {}

  async req(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    body?: unknown,
    extra: { headers?: Record<string, string>; csrf?: boolean } = {},
  ) {
    const res = await this.app.inject({
      method,
      url,
      headers: {
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(extra.csrf === false ? {} : { "x-financer-csrf": "1" }),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(extra.headers ?? {}),
      },
      payload: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers["set-cookie"];
    const first = Array.isArray(set) ? set[0] : set;
    if (first) {
      const pair = first.split(";")[0] ?? "";
      this.cookie = pair.endsWith("=") ? "" : pair;
    }
    return res;
  }

  json<T = Record<string, unknown>>(res: { body: string }): T {
    return JSON.parse(res.body) as T;
  }
}

export function multipart(
  filename: string,
  content: string | Buffer,
  contentType = "text/csv",
): { body: Buffer; headers: Record<string, string> } {
  const boundary = "----financertest";
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    ),
    typeof content === "string" ? Buffer.from(content) : content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return {
    body,
    headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-financer-csrf": "1" },
  };
}
