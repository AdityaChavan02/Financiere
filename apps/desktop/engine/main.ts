/**
 * The Financiere engine for the desktop app: the same API and the same screens as the server version, with the
 * database inside this process (PGlite) and every byte of data in one folder on this computer.
 *
 * The desktop shell starts it with FINANCIERE_DATA (the data folder) and FINANCIERE_RESOURCES (where the screens
 * and migrations were installed). It listens on 127.0.0.1 on a free port and prints one line,
 * "FINANCIERE_READY http://127.0.0.1:<port>", once it is ready. It stops when the shell closes its input.
 *
 * First start: creates the folder, a random encryption key (secrets.json, readable by this user only), the
 * database and its schema. Later starts: applies any new migrations, nothing else.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { buildApp } from "../../api/src/app.js";
import { backfillIcons } from "../../api/src/category-catalogue-service.js";
import { loadConfig } from "../../api/src/config.js";
import { fxRefreshHandler } from "../../api/src/fx-service.js";
import { enqueue, startWorker } from "../../api/src/jobs.js";
import { recurringMaintainHandler } from "../../api/src/recurring-service.js";
import { pglitePool, requestScope } from "./pglite-pool.js";

const DATA = resolve(process.env.FINANCIERE_DATA ?? join(process.env.APPDATA ?? ".", "Financiere"));
const RES = resolve(process.env.FINANCIERE_RESOURCES ?? ".");
const WEB = join(RES, "web");
const MIGRATIONS = join(RES, "migrations");

mkdirSync(join(DATA, "files"), { recursive: true });

// ------------------------------------------------------------------ the encryption key, made once
const secretsFile = join(DATA, "secrets.json");
if (!existsSync(secretsFile)) {
  writeFileSync(secretsFile, JSON.stringify({ fieldKey: randomBytes(32).toString("hex") }, null, 2), {
    mode: 0o600,
    flag: "wx",
  });
}
const secrets = JSON.parse(readFileSync(secretsFile, "utf8")) as { fieldKey: string };

// ------------------------------------------------------------------ the database
const STR = (v: string) => v; // int8 and numeric come back as strings, exactly as with node-postgres
const db = new PGlite(join(DATA, "db"), {
  extensions: { vector, pg_trgm },
  parsers: { 20: STR, 1700: STR },
});
await db.waitReady;

// the same bookkeeping as apps/api/src/db.ts (same table, same checksums), so a database moves between the two
await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
const done = new Map(
  (
    await db.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations")
  ).rows.map((r) => [r.name, r.checksum]),
);
for (const file of readdirSync(MIGRATIONS)
  .filter((f) => /^\d{3}_.+\.sql$/.test(f))
  .sort()) {
  const sql = readFileSync(join(MIGRATIONS, file), "utf8");
  const checksum = createHash("sha256").update(sql).digest("hex");
  const previous = done.get(file);
  if (previous !== undefined) {
    if (previous !== checksum) throw new Error(`Migration ${file} was modified after it was applied`);
    continue;
  }
  await db.transaction(async (tx) => {
    await tx.exec(sql);
    await tx.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [file, checksum]);
  });
}
await db.exec("SET search_path TO public");

const pool = pglitePool(db);
const config = loadConfig({
  NODE_ENV: "production",
  DATABASE_URL: "pglite://this-computer",
  FIELD_ENCRYPTION_KEY: secrets.fieldKey,
  STORAGE_DIR: join(DATA, "files"),
  REGISTRATION: "first",
  COOKIE_SECURE: "false",
  LOG_LEVEL: process.env.FINANCIERE_LOG ?? "warn",
  HOST: "127.0.0.1",
  PORT: "3201",
  // one person on one computer: the per-client limits still apply, sized for one user
  RATE_LIMIT_PER_MINUTE: "3000",
  // automated test runs sign in many times a minute; a person never sets this
  ...(process.env.LOGIN_RATE_LIMIT_PER_MINUTE
    ? { LOGIN_RATE_LIMIT_PER_MINUTE: process.env.LOGIN_RATE_LIMIT_PER_MINUTE }
    : {}),
} as NodeJS.ProcessEnv);

await backfillIcons(pool as never);
let nextId = 1;
const app = await buildApp({
  config,
  pool: pool as never,
  llm: null,
  embedder: null,
  requestScope: (run) => requestScope.run({ id: nextId++ }, run),
});

// ------------------------------------------------------------------ the screens, as nginx serves them on a server
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};
app.get("/*", async (request, reply) => {
  const path = decodeURIComponent((request.url.split("?")[0] ?? "/").replace(/^\/+/, ""));
  if (path.startsWith("api/"))
    return reply.status(404).send({ error: { code: "not_found", message: "Not found" } });
  let file = resolve(join(WEB, normalize(path)));
  if (!file.startsWith(WEB + sep) || !existsSync(file) || statSync(file).isDirectory())
    file = join(WEB, "index.html");
  const isIndex = file.endsWith(`${sep}index.html`);
  reply
    .header("content-type", TYPES[extname(file).toLowerCase()] ?? "application/octet-stream")
    .header("x-content-type-options", "nosniff")
    .header("cross-origin-opener-policy", "same-origin")
    .header("cross-origin-embedder-policy", "require-corp")
    .header("cross-origin-resource-policy", "same-origin")
    .header(
      "cache-control",
      isIndex
        ? "no-cache"
        : path.startsWith("assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=2592000",
    );
  if (isIndex) reply.header("content-security-policy", CSP).header("x-frame-options", "DENY");
  return reply.send(readFileSync(file));
});

// ------------------------------------------------------------------ background work, as on the server
const worker = startWorker(
  pool as never,
  {
    "fx.refresh": fxRefreshHandler({ enabled: false }),
    "recurring.maintain": recurringMaintainHandler,
  },
  { log: (msg, extra) => app.log.warn(extra ?? {}, msg) },
);
await enqueue(pool as never, "recurring.maintain", {}, { dedupeKey: "daily" });

const address = await app.listen({ host: "127.0.0.1", port: Number(process.env.FINANCIERE_PORT ?? 0) });
process.stdout.write(`FINANCIERE_READY ${address}\n`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await worker.stop();
  await app.close();
  await db.close();
  process.exit(0);
};
// the shell sets this and closes our input when it exits, even if it is killed
if (process.env.FINANCIERE_WATCH_STDIN === "1") {
  process.stdin.on("end", () => void stop());
  process.stdin.resume();
}
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
