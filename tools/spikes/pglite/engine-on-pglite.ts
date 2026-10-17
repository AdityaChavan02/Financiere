/**
 * Spike: the real API (Fastify + all routes + all SQL, unchanged) running on PGlite, Postgres compiled to WebAssembly,
 * in the same process, with no network between the code and the data. Compares with the Docker Postgres numbers.
 *   see README.md in this folder
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { buildApp } from "../../../apps/api/src/app.ts";
import { loadConfig } from "../../../apps/api/src/config.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const repo = here("../../..");
const seed = readFileSync(`${repo}/apps/api/src/demo/demo-seed.ts`, "utf8");
const email = /email: "([^"]+)"/.exec(seed)?.[1] as string;
const password = /password: "([^"]+)"/.exec(seed)?.[1] as string;

const STR = (v: string) => v; // pg hands back int8 and numeric as strings; the code relies on that
const DIR = process.env.PGDATA_DIR ?? here("./pgdata");
let t = performance.now();
const db = new PGlite(DIR, {
  extensions: { vector, pg_trgm },
  parsers: { 20: STR, 1700: STR },
});
await db.waitReady;
console.log(
  process.env.BUILD ? "boot (new)" : "boot (reopen existing 63k-transaction database)",
  Math.round(performance.now() - t),
  "ms",
);
if (process.env.BUILD) {
  t = performance.now();
  for (const f of readdirSync(`${repo}/apps/api/migrations`)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await db.exec(readFileSync(`${repo}/apps/api/migrations/${f}`, "utf8"));
  console.log("schema", Math.round(performance.now() - t), "ms");
  t = performance.now();
  await db.exec(readFileSync(process.env.DATA_SQL ?? here("./scale-data.sql"), "utf8"));
  await db.exec("SET search_path TO public");
  console.log("data loaded", Math.round(performance.now() - t), "ms");
  t = performance.now();
  await db.exec("VACUUM ANALYZE");
  console.log("vacuum analyze", Math.round(performance.now() - t), "ms");
  await db.close();
  process.exit(0);
}
await db.exec("SET search_path TO public");

// the smallest stand-in for pg.Pool that the API needs
const QLOG: { text: string; ms: number }[] = [];
const run = async (text: string, params?: unknown[]) => {
  const q0 = performance.now();
  const r = await db.query(text, params as unknown[]);
  QLOG.push({ text, ms: performance.now() - q0 });
  return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length, fields: r.fields };
};
const pool = {
  query: run,
  connect: async () => ({ query: run, release: () => {} }),
  end: async () => {},
  on: () => pool,
} as never;

const config = loadConfig({
  ...process.env,
  NODE_ENV: "test",
  LOG_LEVEL: "error",
  DATABASE_URL: "pglite://memory",
} as NodeJS.ProcessEnv);
const app = await buildApp({ config, pool, llm: null, embedder: null });

let cookie = "";
const call = async (url: string, method: "GET" | "POST" = "GET", body?: unknown) => {
  const res = await app.inject({
    method,
    url,
    headers: {
      "x-financer-csrf": "1",
      ...(cookie ? { cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    payload: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers["set-cookie"];
  const first = Array.isArray(set) ? set[0] : set;
  if (first) cookie = (first.split(";")[0] as string).endsWith("=") ? "" : (first.split(";")[0] as string);
  return res;
};

t = performance.now();
const login = await call("/api/auth/login", "POST", { email, password });
console.log("login body", login.body.slice(0, 300));
console.log("login", login.statusCode, Math.round(performance.now() - t), "ms (password hashing)");

const paths = [
  "/api/auth/me",
  "/api/home",
  "/api/accounts",
  "/api/categories",
  "/api/transactions?limit=50",
  "/api/goals",
  "/api/recurring",
  "/api/recurring/bills",
  "/api/notifications",
  "/api/insights",
  "/api/investments",
  "/api/plan",
  "/api/plan/templates",
  "/api/ledger/properties",
  "/api/ledger/policies",
  "/api/ledger/holdings",
  "/api/settings",
  "/api/search?q=food",
];
const rows = [];
for (const p of [
  "/api/home",
  "/api/insights",
  "/api/categories",
  "/api/transactions?limit=50",
  "/api/goals",
  "/api/plan",
  "/api/notifications",
]) {
  await call(p); // warm
  QLOG.length = 0;
  await call(p);
  const total = QLOG.reduce((a, q) => a + q.ms, 0);
  console.log(`== ${p}: ${QLOG.length} queries, ${total.toFixed(1)} ms in SQL`);
  for (const q of [...QLOG].sort((a, b) => b.ms - a.ms).slice(0, 4))
    console.log(`  ${q.ms.toFixed(1).padStart(6)} ms  ${q.text.replace(/\s+/g, " ").slice(0, 110)}`);
}
for (const p of paths) {
  const ts: number[] = [];
  let status = 0;
  let bytes = 0;
  for (let i = 0; i < 15; i++) {
    const s = performance.now();
    const r = await call(p);
    ts.push(performance.now() - s);
    status = r.statusCode;
    bytes = r.rawPayload.length;
  }
  ts.sort((a, b) => a - b);
  rows.push({
    path: p,
    status,
    p50: ts[7]?.toFixed(1),
    p95: ts[13]?.toFixed(1),
    kb: (bytes / 1024).toFixed(1),
  });
}
console.table(rows);
const m = process.memoryUsage();
console.log(
  `memory after the run: rss ${(m.rss / 1048576).toFixed(0)} MB, heap ${(m.heapUsed / 1048576).toFixed(0)} MB, external ${(m.external / 1048576).toFixed(0)} MB`,
);
await app.close();
process.exit(0);
