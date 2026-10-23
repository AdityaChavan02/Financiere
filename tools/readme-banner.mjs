/**
 * Draws the README banner (docs/assets/banner.png) from the product's own colours and typeface and two of the
 * pictures from tools/readme-shots.mjs.   node tools/readme-banner.mjs
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const url = (p) => pathToFileURL(resolve(p)).href;
const font = url("apps/web/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2");
const light = url("docs/assets/dashboard.png");
const dark = url("docs/assets/dashboard-dark.png");

const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Geist; src: url("${font}") format("woff2"); font-weight: 100 900; }
:root { --paper:#fafaf8; --ink:#171715; --muted:#5a5a54; --brand:#0b7a57; --amber:#e8b33a; }
* { box-sizing: border-box; margin: 0; }
body { width: 1600px; height: 440px; overflow: hidden; font-family: Geist, "Segoe UI", sans-serif; color: var(--ink);
  background:
    radial-gradient(ellipse at 6% 4%, color-mix(in srgb, var(--brand) 18%, transparent), transparent 40%),
    radial-gradient(ellipse at 70% 110%, color-mix(in srgb, var(--brand) 14%, transparent), transparent 45%),
    var(--paper); position: relative; }
.copy { position: absolute; left: 88px; top: 0; bottom: 0; width: 760px; display: flex; flex-direction: column; justify-content: center; }
.mark { display: flex; align-items: center; gap: 16px; font-size: 26px; font-weight: 600; margin-bottom: 26px; }
.mark svg { width: 52px; height: 52px; }
h1 { font-size: 66px; line-height: 1.04; letter-spacing: -0.03em; font-weight: 600; }
h1 em { font-style: italic; font-weight: 500; color: var(--brand); }
p { margin-top: 20px; font-size: 23px; line-height: 1.45; color: var(--muted); max-width: 700px; }
.chips { display: flex; gap: 12px; margin-top: 28px; }
.chips span { font-size: 15px; font-weight: 600; padding: 7px 14px; border-radius: 999px; background: #fff; border: 1px solid #e3e3dd; }
.chips span.g { background: #e3f1ea; border-color: #bfe0cf; color: #064e37; }
.shot { position: absolute; border-radius: 16px; border: 1px solid #e3e3dd; box-shadow: 0 30px 60px -20px rgba(23,23,21,.28), 0 8px 20px -8px rgba(23,23,21,.14); overflow: hidden; background: #fff; }
.shot img { display: block; width: 100%; }
.s1 { left: 930px; top: 70px; width: 760px; transform: rotate(-2deg); z-index: 2; }
.s2 { left: 1110px; top: 190px; width: 700px; transform: rotate(3deg); z-index: 1; }
</style>
<body>
<div class="copy">
  <div class="mark"><svg viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#171715"/><path d="M18 20h28M18 32h20M18 44h12" stroke="#fafaf8" stroke-width="5" stroke-linecap="round"/><circle cx="46" cy="44" r="7" fill="#e8b33a"/></svg>Financiere</div>
  <h1>Your family's money, <em>counted right.</em></h1>
  <p>Accounts, budgets, bills, goals and investments in one calm place. Every figure explained, and every byte kept on your own computer.</p>
  <div class="chips"><span class="g">Private by design</span><span>Windows app</span><span>Works offline</span></div>
</div>
<div class="shot s2"><img src="${dark}"></div>
<div class="shot s1"><img src="${light}"></div>
</body>`;

const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1600, height: 440 }, deviceScaleFactor: 1.5 });
// a page built in memory may not read local files, so it is written next to the output and opened from there
mkdirSync("tools/out", { recursive: true });
writeFileSync("tools/out/banner.html", html, "utf8");
await page.goto(url("tools/out/banner.html"), { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(400);
await page.screenshot({ path: "docs/assets/banner.png" });
await browser.close();
console.log("wrote docs/assets/banner.png");
