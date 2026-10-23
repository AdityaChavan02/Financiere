/**
 * Takes the product pictures used in the README, from a running copy of the app that holds the demo household
 * (a fictional family; see apps/api/src/demo). Nothing of a real household is ever shown.
 *   node tools/readme-shots.mjs [baseUrl] [outDir]
 * Needs Playwright (apps/web) and Microsoft Edge.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const base = process.argv[2] ?? "http://127.0.0.1:3200";
const out = process.argv[3] ?? "docs/assets";
mkdirSync(out, { recursive: true });

const seed = readFileSync(new URL("../apps/api/src/demo/demo-seed.ts", import.meta.url), "utf8");
const email = /email: "([^"]+)"/.exec(seed)?.[1];
const password = /password: "([^"]+)"/.exec(seed)?.[1];
if (!email || !password) throw new Error("demo sign-in not found");

const SHOTS = [
  { file: "dashboard", route: "/", scheme: "light" },
  { file: "dashboard-dark", route: "/", scheme: "dark" },
  { file: "transactions", route: "/transactions", scheme: "light" },
  { file: "plan", route: "/plan", scheme: "light" },
  { file: "reports", route: "/reports", scheme: "light" },
  { file: "investments", route: "/investments", scheme: "light" },
  { file: "insights", route: "/insights", scheme: "light" },
  { file: "accounts", route: "/accounts", scheme: "light" },
];

const browser = await chromium.launch({ channel: "msedge" });
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1.5,
    colorScheme: scheme,
  });
  const login = await ctx.request.post(`${base}/api/auth/login`, {
    headers: { "X-Financer-CSRF": "1" },
    data: { email, password },
  });
  if (!login.ok()) throw new Error(`sign-in failed (${login.status()})`);
  const page = await ctx.newPage();
  for (const s of SHOTS.filter((x) => x.scheme === scheme)) {
    await page.goto(`${base}${s.route}`);
    await page.locator("main h1, main h2").first().waitFor();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1200); // charts finish their first draw
    await page.screenshot({ path: `${out}/${s.file}.png` });
    console.log("wrote", `${out}/${s.file}.png`);
  }
  if (scheme === "light") {
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      colorScheme: "light",
      hasTouch: true,
    });
    await phone.request.post(`${base}/api/auth/login`, {
      headers: { "X-Financer-CSRF": "1" },
      data: { email, password },
    });
    const p = await phone.newPage();
    await p.goto(`${base}/`);
    await p.locator("main h1, main h2").first().waitFor();
    await p.waitForLoadState("networkidle");
    await p.waitForTimeout(1200);
    await p.screenshot({ path: `${out}/phone.png` });
    console.log("wrote", `${out}/phone.png`);
    await phone.close();
  }
  await ctx.close();
}
await browser.close();
