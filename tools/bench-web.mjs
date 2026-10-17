/**
 * Screen-level baseline in a real browser (Edge): for each route, a cold load (empty cache) and a warm load (cached
 * assets), reporting requests, bytes over the wire, API calls, time until the page's main heading shows, LCP and
 * long main-thread tasks.
 *   node tools/bench-web.mjs [baseUrl]
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const base = process.argv[2] ?? "http://127.0.0.1:3200";
const seed = readFileSync(new URL("../apps/api/src/demo/demo-seed.ts", import.meta.url), "utf8");
const email = /email: "([^"]+)"/.exec(seed)?.[1];
const password = /password: "([^"]+)"/.exec(seed)?.[1];

const routes = process.env.ROUTES?.split(",").map((r) => (r.startsWith("/") ? r : `/${r}`)) ?? [
  "/",
  "/transactions",
  "/budgets",
  "/plan",
  "/accounts",
  "/properties",
  "/policies",
  "/insights",
  "/scan",
];

// LATENCY_MS=80 emulates a normal home/mobile connection (round-trip latency, 20 Mbit/s down, 10 up)
const LATENCY = Number(process.env.LATENCY_MS ?? 0);
async function throttle(page) {
  if (!LATENCY) return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: LATENCY,
    downloadThroughput: (20 * 1024 * 1024) / 8,
    uploadThroughput: (10 * 1024 * 1024) / 8,
  });
}

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const login = await ctx.request.post(`${base}/api/auth/login`, {
  headers: { "X-Financer-CSRF": "1" },
  data: { email, password },
});
if (!login.ok()) throw new Error(`login ${login.status()}`);

async function measure(path, label) {
  const page = await ctx.newPage();
  await throttle(page);
  let reqs = 0;
  let api = 0;
  let wire = 0;
  const apiMs = [];
  const starts = new Map();
  page.on("request", (r) => {
    reqs++;
    if (r.url().includes("/api/")) {
      api++;
      starts.set(r, performance.now());
    }
  });
  page.on("requestfinished", async (r) => {
    try {
      const s = await r.sizes();
      wire += s.responseBodySize + s.responseHeadersSize;
    } catch {}
    if (starts.has(r)) apiMs.push(performance.now() - starts.get(r));
  });
  await page.addInitScript(() => {
    window.__heading = 0;
    window.__content = 0;
    const check = () => {
      const main = document.querySelector("main");
      if (main?.querySelector("h1, h2") && !window.__heading) window.__heading = performance.now();
      if (
        main?.querySelector("h1, h2") &&
        !main.querySelector('[class*="animate-pulse"], [aria-busy="true"]') &&
        !window.__content
      )
        window.__content = performance.now();
      if (!window.__content) requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
    window.__lcp = 0;
    window.__long = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__long += Math.max(0, e.duration - 50);
    }).observe({ type: "longtask", buffered: true });
  });
  const t0 = performance.now();
  await page.goto(base + path, { waitUntil: "commit" });
  await page.waitForFunction(() => window.__content > 0, null, { timeout: 30000, polling: "raf" });
  const heading = await page.evaluate(() => window.__heading);
  const content = await page.evaluate(() => window.__content);
  await page.waitForLoadState("networkidle").catch(() => {});
  const idle = performance.now() - t0;
  const m = await page.evaluate(() => ({ lcp: window.__lcp, blocking: window.__long }));
  void t0;
  await page.close();
  return {
    route: path,
    load: label,
    heading_ms: Math.round(heading),
    content_ms: Math.round(content),
    idle_ms: Math.round(idle),
    lcp_ms: Math.round(m.lcp),
    blocking_ms: Math.round(m.blocking),
    requests: reqs,
    api_calls: api,
    wire_kb: Math.round(wire / 1024),
  };
}

const rows = [];
for (const r of routes) {
  rows.push(await measure(r, "cold")); // first visit in this context fills the cache, so the next is warm
  rows.push(await measure(r, "warm"));
}
console.table(rows);
await browser.close();
