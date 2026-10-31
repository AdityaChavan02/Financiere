/**
 * Browser timing: how long a click on a menu link takes until the screen has its content (no skeleton left), on the demo household.
 *   node tools/bench-browser.mjs [baseUrl] [runs]
 * Uses the Playwright already installed for the browser tests (Edge). Prints median and worst per screen, in ms. The target in
 * CLAUDE.md is 100 ms once the app is open; screens that fetch data are judged on the fetch finishing, not on the first paint.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const base = process.argv[2] ?? "http://127.0.0.1:3200";
const runs = Number(process.argv[3] ?? 5);
const seed = readFileSync(new URL("../apps/api/src/demo/demo-seed.ts", import.meta.url), "utf8");
const email = /DEMO_LOGIN = \{\s*email: "([^"]+)"/.exec(seed)?.[1];
const password = /DEMO_LOGIN = \{[^}]*?password: "([^"]+)"/s.exec(seed)?.[1];

const screens = ["/", "/transactions", "/accounts", "/bills", "/plan", "/reports", "/investments", "/insights", "/settings", "/import"];

const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage();
await page.goto(`${base}/login`);
await page.getByLabel(/email/i).fill(email);
await page.getByLabel(/password/i).first().fill(password);
await page.getByRole("button", { name: "Sign in", exact: true }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
await page.waitForLoadState("networkidle");

/** Click the menu link and wait until nothing on the page is a loading skeleton; returns ms. */
const timeClick = (href) =>
  page.evaluate(
    (h) =>
      new Promise((resolve) => {
        const a = document.querySelector(`a[href="${h}"]`);
        if (!a) return resolve(null);
        const t0 = performance.now();
        const done = () => resolve(Math.round(performance.now() - t0));
        const settled = () => !document.querySelector(".animate-pulse, [aria-busy='true']");
        a.click();
        const check = () => requestAnimationFrame(() => (settled() && performance.now() - t0 > 16 ? done() : check()));
        check();
        setTimeout(done, 8000);
      }),
    href,
  );

const rows = [];
for (const s of screens) {
  const t = [];
  for (let i = 0; i < runs; i++) {
    // go somewhere else first so every run is a real navigation
    await timeClick(s === "/settings" ? "/" : "/settings");
    const ms = await timeClick(s);
    if (ms !== null) t.push(ms);
  }
  t.sort((a, b) => a - b);
  rows.push({ screen: s, runs: t.length, median: t[Math.floor(t.length / 2)] ?? null, worst: t[t.length - 1] ?? null });
}
console.table(rows);
const med = rows.filter((r) => r.median !== null).map((r) => r.median);
console.log(`screens measured ${med.length}/${screens.length}; median of medians ${med.sort((a, b) => a - b)[Math.floor(med.length / 2)]} ms`);
await browser.close();
