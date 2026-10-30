/**
 * Latency baseline: logs in (demo household from the project's own seed file) and times the endpoints the screens call.
 *   node tools/bench-api.mjs [baseUrl] [runs]
 * Prints p50 / p95 per endpoint (ms), response bytes (as sent) and whether the response was compressed.
 */
import { readFileSync } from "node:fs";

const base = process.argv[2] ?? "http://127.0.0.1:3200";
const runs = Number(process.argv[3] ?? 15);
const seed = readFileSync(new URL("../apps/api/src/demo/demo-seed.ts", import.meta.url), "utf8");
const email = /DEMO_LOGIN = \{\s*email: "([^"]+)"/.exec(seed)?.[1];
const password = /DEMO_LOGIN = \{[^}]*?password: "([^"]+)"/s.exec(seed)?.[1];

const headers = { "Content-Type": "application/json", "X-Financer-CSRF": "1", "Accept-Encoding": "gzip, br" };
const login = await fetch(`${base}/api/auth/login`, {
  method: "POST",
  headers,
  body: JSON.stringify({ email, password }),
});
if (!login.ok) {
  console.error("login failed", login.status, await login.text());
  process.exit(1);
}
const cookie = login.headers
  .getSetCookie()
  .map((c) => c.split(";")[0])
  .join("; ");
const h = { ...headers, Cookie: cookie };

const paths = [
  "/api/auth/me",
  "/api/home",
  "/api/accounts",
  "/api/categories",
  "/api/transactions?limit=50",
  "/api/budgets",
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
  "/api/ledger/pending",
  "/api/settings",
  "/api/reminders",
  "/api/preferences/dashboard.layout",
  "/api/search?q=food",
  "/api/reports/summary",
  "/api/exchange-rates",
];

const pct = (a, p) => a[Math.min(a.length - 1, Math.floor((a.length * p) / 100))];
const rows = [];
for (const p of paths) {
  const t = [];
  let bytes = 0;
  let status = 0;
  let enc = "";
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    const r = await fetch(base + p, { headers: h });
    const buf = await r.arrayBuffer();
    t.push(performance.now() - s);
    bytes = buf.byteLength;
    status = r.status;
    enc = r.headers.get("content-encoding") ?? "";
  }
  t.sort((a, b) => a - b);
  rows.push({
    path: p,
    status,
    p50: pct(t, 50).toFixed(1),
    p95: pct(t, 95).toFixed(1),
    kb: (bytes / 1024).toFixed(1),
    enc,
  });
}
console.table(rows);
const ok = rows.filter((r) => r.status === 200);
console.log(
  `sum of p50 over ${ok.length} endpoints: ${ok.reduce((s, r) => s + Number(r.p50), 0).toFixed(0)} ms; slowest: ${[
    ...ok,
  ]
    .sort((a, b) => Number(b.p50) - Number(a.p50))
    .slice(0, 5)
    .map((r) => `${r.path} ${r.p50}`)
    .join(", ")}`,
);
