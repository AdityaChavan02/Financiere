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
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { buildApp } from "../../api/src/app.js";
import { backfillIcons } from "../../api/src/category-catalogue-service.js";
import { loadConfig } from "../../api/src/config.js";
import { parseLicenseStatus, registerDesktopLicense } from "../../api/src/desktop-license.js";
import { registerDesktopRemember } from "../../api/src/desktop-remember.js";
import { fxRefreshHandler } from "../../api/src/fx-service.js";
import { enqueue, startWorker } from "../../api/src/jobs.js";
import { recurringMaintainHandler } from "../../api/src/recurring-service.js";
import { migratePglite, PG_PARSERS, pendingMigrations } from "./migrate.js";
import { pglitePool, requestScope } from "./pglite-pool.js";
import { removeSnapshots, snapshot } from "./snapshots.js";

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
const db = new PGlite(join(DATA, "db"), { extensions: { vector, pg_trgm }, parsers: PG_PARSERS });
await db.waitReady;

if ((await pendingMigrations(db, MIGRATIONS)).length > 0) await snapshot(db, DATA, "before-update");
await migratePglite(db, MIGRATIONS);

const pool = pglitePool(db);
const config = loadConfig({
  NODE_ENV: "production",
  DATABASE_URL: "pglite://this-computer",
  FIELD_ENCRYPTION_KEY: secrets.fieldKey,
  STORAGE_DIR: join(DATA, "files"),
  SPEECH_MODELS_DIR: join(RES, "models"),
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

// ------------------------------------------------------------------ remember me on this computer
// The shell keeps a device key in the Windows Credential Manager and gives it to this process, with a nonce that only
// the app window knows, through the environment. Both are taken out of the environment at once. Without them (the
// engine run by hand, tests) the feature is simply off.
const deviceKey = process.env.FINANCIERE_DEVICE_KEY ?? "";
const launchNonce = process.env.FINANCIERE_LAUNCH_NONCE ?? "";
delete process.env.FINANCIERE_DEVICE_KEY;
delete process.env.FINANCIERE_LAUNCH_NONCE;
if (/^[0-9a-f]{64}$/.test(deviceKey) && launchNonce.length >= 32)
  registerDesktopRemember(app, {
    deviceKey: Buffer.from(deviceKey, "hex"),
    nonce: launchNonce,
    file: join(DATA, "remember.bin"),
  });

// ------------------------------------------------------------------ the licence, as the shell checked it
// the shell verified the signature and the dates; this only lets the window show a warning near the end
registerDesktopLicense(app, parseLicenseStatus(process.env.FINANCIERE_LICENSE_STATUS));
delete process.env.FINANCIERE_LICENSE_STATUS;

// ------------------------------------------------------------------ safety copies
// a copy of the whole database before an import is written, so a bad import can always be taken back
app.addHook("preHandler", async (request) => {
  const path = request.url.split("?")[0] ?? "";
  if (request.method === "POST" && /^\/api\/import\/(commit|sessions\/[^/]+\/commit)$/.test(path)) {
    try {
      await snapshot(db, DATA, "before-import");
    } catch (err) {
      app.log.warn({ err }, "could not take the safety copy before an import");
    }
  }
});
app.addHook("onResponse", async (request, reply) => {
  if (
    request.method === "DELETE" &&
    request.url.split("?")[0] === "/api/privacy/household" &&
    reply.statusCode < 300
  )
    removeSnapshots(DATA);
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

// The same address every launch, because the browser keeps saved preferences and half-finished setup per
// address; any free port only when this one is taken.
const WANTED_PORT = Number(process.env.FINANCIERE_PORT ?? 38417);
const address = await app
  .listen({ host: "127.0.0.1", port: WANTED_PORT })
  .catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EADDRINUSE" || WANTED_PORT === 0) throw err;
    return app.listen({ host: "127.0.0.1", port: 0 });
  });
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
