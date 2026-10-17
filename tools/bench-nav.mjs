/**
 * In-app navigation latency: with the app already open, click each sidebar link and time how long until the new
 * screen shows its heading and no loading skeleton (that is "the content is there"). First visit and revisit.
 *   node tools/bench-nav.mjs [baseUrl]
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const base = process.argv[2] ?? "http://127.0.0.1:3200";
const seed = readFileSync(new URL("../apps/api/src/demo/demo-seed.ts", import.meta.url), "utf8");
const email = /email: "([^"]+)"/.exec(seed)?.[1];
const password = /password: "([^"]+)"/.exec(seed)?.[1];

const hrefs = [
  "/transactions",
  "/accounts",
  "/plan",
  "/",
  "/insights",
  "/properties",
  "/policies",
  "/transactions",
  "/accounts",
  "/",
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
const page = await ctx.newPage();
await throttle(page);
const tLoad = performance.now();
await page.goto(`${base}/`);
await page.locator("main h1, main h2").first().waitFor();
await page.waitForLoadState("networkidle");
console.log(
  `cold start to first content: ${Math.round(performance.now() - tLoad)} ms (latency ${LATENCY} ms)`,
);

// "ready" = the URL is the target, a heading shows, no skeleton, and no API call is still in flight (two checks in a row)
const pending = new Set();
page.on("request", (r) => r.url().includes("/api/") && pending.add(r));
page.on("requestfinished", (r) => pending.delete(r));
page.on("requestfailed", (r) => pending.delete(r));
async function ready(href, t0, prev) {
  let ok = 0;
  for (;;) {
    const s = await page.evaluate(() => {
      const main = document.querySelector("main");
      return {
        path: location.pathname,
        heading: main?.querySelector("h1, h2")?.textContent ?? "",
        busy: !!main?.querySelector('[class*="animate-pulse"], [aria-busy="true"]'),
      };
    });
    ok = s.path === href && s.heading && s.heading !== prev && !s.busy && pending.size === 0 ? ok + 1 : 0;
    if (ok >= 2) return performance.now() - t0;
    if (performance.now() - t0 > 20000) return -1;
  }
}

const rows = [];
const seen = new Set();
for (const href of hrefs) {
  let api = 0;
  const onReq = (r) => r.url().includes("/api/") && api++;
  page.on("request", onReq);
  const link = page.locator(`nav a[href="${href}"], aside a[href="${href}"]`).first();
  if ((await link.count()) === 0) {
    page.off("request", onReq);
    rows.push({ to: href, visit: "no link", ms: "" });
    continue;
  }
  const prev = await page.evaluate(() => document.querySelector("main h1, main h2")?.textContent ?? "");
  const t0 = performance.now();
  await link.click();
  const ms = await ready(href, t0, prev);
  await page.waitForTimeout(150);
  page.off("request", onReq);
  rows.push({ to: href, visit: seen.has(href) ? "revisit" : "first", ms: Math.round(ms), api_calls: api });
  seen.add(href);
}
console.table(rows);
const nums = (v) =>
  rows
    .filter((r) => r.visit === v)
    .map((r) => r.ms)
    .sort((a, b) => a - b);
for (const v of ["first", "revisit"]) {
  const n = nums(v);
  if (n.length) console.log(`${v}: median ${n[Math.floor(n.length / 2)]} ms over ${n.length} screens`);
}
await browser.close();
