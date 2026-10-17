/**
 * Design measurements from the rendered app (not from the source): for every screen, at three widths and in light
 * and dark, take a screenshot and collect what the browser actually computed.
 *
 *   node tools/design-audit.mjs [baseUrl] [outDir]
 *
 * Writes <outDir>/screens/*.png and <outDir>/measurements.json, and prints a summary of what drifts from a scale:
 * font sizes, radii, spacing off the 4 px grid, tap targets under 24 px (WCAG 2.2) or 44 px (touch), text under 12 px,
 * colours that are not design tokens, and horizontal overflow.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const base = process.argv[2] ?? "http://127.0.0.1:3200";
const out = process.argv[3] ?? "audit_reports/design-audit";
mkdirSync(`${out}/screens`, { recursive: true });

const seed = readFileSync(new URL("../apps/api/src/demo/demo-seed.ts", import.meta.url), "utf8");
const email = /email: "([^"]+)"/.exec(seed)?.[1];
const password = /password: "([^"]+)"/.exec(seed)?.[1];

const ROUTES = [
  "",
  "transactions",
  "accounts",
  "bills",
  "scan",
  "plan",
  "investments",
  "reports",
  "people",
  "properties",
  "holdings",
  "policies",
  "documents",
  "business",
  "insights",
  "alerts",
  "assistant",
  "board",
  "import",
  "categories",
  "rules",
  "organise",
  "settings",
];
const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 820, height: 1100 },
  { name: "phone", width: 390, height: 844 },
];
const THEMES = ["light", "dark"];

/** Runs in the page: returns histograms of what is computed on every visible element. */
function measure() {
  const px = (v) => Math.round(Number.parseFloat(v) * 100) / 100;
  const bump = (m, k, example) => {
    const e = m[k] ?? { n: 0, ex: [] };
    e.n++;
    if (example && e.ex.length < 3) e.ex.push(example);
    m[k] = e;
  };
  const label = (el) =>
    `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${
      typeof el.className === "string" && el.className
        ? `.${el.className.split(/\s+/).slice(0, 2).join(".")}`
        : ""
    } "${(el.textContent ?? "").trim().slice(0, 24)}"`;

  const r = {
    fontSize: {},
    fontWeight: {},
    lineHeightRatio: {},
    radius: {},
    shadow: {},
    padding: {},
    gap: {},
    offGrid: {},
    smallText: [],
    smallTargets: [],
    colors: {},
    bgs: {},
    transitions: {},
    cards: [],
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    h1: document.querySelectorAll("h1").length,
    headingOrder: [],
    imgsNoAlt: 0,
    inputsNoLabel: 0,
    textBlocksWide: 0,
  };
  const all = [...document.querySelectorAll("body *")];
  for (const el of all) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);

    if (hasText) {
      const fs = px(cs.fontSize);
      bump(r.fontSize, fs, label(el));
      bump(r.fontWeight, cs.fontWeight);
      const lh = cs.lineHeight === "normal" ? 1.2 : px(cs.lineHeight) / fs;
      bump(r.lineHeightRatio, `${fs}px:${Math.round(lh * 100) / 100}`);
      if (fs < 12) r.smallText.push(`${fs}px ${label(el)}`);
      bump(r.colors, cs.color, label(el));
      const width = box.width;
      const chars = (el.textContent ?? "").length;
      if (chars > 90 && width / (fs * 0.5) > 100) r.textBlocksWide++;
    }
    const rad = cs.borderTopLeftRadius;
    if (rad !== "0px") bump(r.radius, rad, label(el));
    if (cs.boxShadow !== "none")
      bump(r.shadow, cs.boxShadow.replace(/rgba?\([^)]*\)/g, "c").slice(0, 60), label(el));
    if (cs.backgroundColor !== "rgba(0, 0, 0, 0)") bump(r.bgs, cs.backgroundColor, label(el));
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const p = px(cs[`padding${side}`]);
      if (p > 0) {
        bump(r.padding, p);
        if (p % 4 !== 0) bump(r.offGrid, `padding ${p}`, label(el));
      }
    }
    for (const g of [cs.rowGap, cs.columnGap]) {
      if (g && g !== "normal") {
        const v = px(g);
        if (v > 0) {
          bump(r.gap, v);
          if (v % 4 !== 0) bump(r.offGrid, `gap ${v}`, label(el));
        }
      }
    }
    const dur = cs.transitionDuration.split(",")[0];
    if (dur && dur !== "0s") bump(r.transitions, `${dur} ${cs.transitionTimingFunction.split(",")[0]}`);

    const interactive = el.matches(
      "a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=radio]",
    );
    const sentence = el.closest("p");
    const inSentence =
      !!sentence && (sentence.textContent ?? "").trim().length > (el.textContent ?? "").trim().length + 12;
    if (
      interactive &&
      !el.closest(".sr-only, [aria-hidden=true]") &&
      cs.display !== "inline" &&
      !inSentence
    ) {
      if (box.width < 24 || box.height < 24)
        r.smallTargets.push(`${Math.round(box.width)}x${Math.round(box.height)} ${label(el)}`);
      else if ((box.width < 44 || box.height < 44) && window.innerWidth < 500)
        r.smallTargets.push(`touch ${Math.round(box.width)}x${Math.round(box.height)} ${label(el)}`);
    }
    if (el.tagName === "IMG" && !el.getAttribute("alt")) r.imgsNoAlt++;
    if (
      el.matches("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea") &&
      !el.getAttribute("aria-label") &&
      !el.getAttribute("aria-labelledby") &&
      !(el.id && document.querySelector(`label[for="${el.id}"]`)) &&
      !el.closest("label")
    )
      r.inputsNoLabel++;
    // card-like surfaces: a border or shadow and a rounded background
    if (
      rad !== "0px" &&
      cs.borderTopWidth !== "0px" &&
      cs.backgroundColor !== "rgba(0, 0, 0, 0)" &&
      box.width > 160 &&
      box.height > 80
    ) {
      r.cards.push({
        w: Math.round(box.width),
        h: Math.round(box.height),
        pt: px(cs.paddingTop),
        pl: px(cs.paddingLeft),
        radius: rad,
        label: label(el),
      });
    }
  }
  let last = 0;
  for (const h of document.querySelectorAll("h1, h2, h3, h4")) {
    const lvl = Number(h.tagName[1]);
    if (lvl - last > 1)
      r.headingOrder.push(`h${last} -> h${lvl} "${(h.textContent ?? "").trim().slice(0, 24)}"`);
    last = lvl;
  }
  // keep payloads small
  r.cards = r.cards.slice(0, 60);
  r.smallText = [...new Set(r.smallText)].slice(0, 12);
  r.smallTargets = [...new Set(r.smallTargets)].slice(0, 20);
  return r;
}

const browser = await chromium.launch({ channel: "msedge" });
const results = [];

for (const theme of THEMES) {
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      colorScheme: theme,
      reducedMotion: "reduce",
    });
    const login = await ctx.request.post(`${base}/api/auth/login`, {
      headers: { "X-Financer-CSRF": "1" },
      data: { email, password },
    });
    if (!login.ok()) throw new Error(`login ${login.status()}`);
    await ctx.addInitScript((t) => {
      try {
        localStorage.setItem("financer.theme", t);
      } catch {}
    }, theme);
    for (const route of ROUTES) {
      const page = await ctx.newPage();
      await page.goto(`${base}/${route}`, { waitUntil: "commit" });
      await page
        .waitForFunction(
          () =>
            document.querySelector("main h1, main h2") &&
            !document.querySelector('main [class*="animate-pulse"]'),
          null,
          { timeout: 15000, polling: 100 },
        )
        .catch(() => {});
      await page.waitForTimeout(400);
      const name = `${route || "dashboard"}-${vp.name}-${theme}`;
      await page.screenshot({ path: `${out}/screens/${name}.png`, fullPage: true });
      const m = await page.evaluate(measure);
      results.push({ route: route || "dashboard", viewport: vp.name, theme, ...m });
      await page.close();
    }
    // the sign-in screen, signed out
    const anon = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      colorScheme: theme,
    });
    const lp = await anon.newPage();
    await lp.goto(`${base}/login`);
    await lp.waitForSelector("form");
    await lp.screenshot({ path: `${out}/screens/login-${vp.name}-${theme}.png`, fullPage: true });
    results.push({ route: "login", viewport: vp.name, theme, ...(await lp.evaluate(measure)) });
    await anon.close();
    await ctx.close();
  }
}
await browser.close();
writeFileSync(`${out}/measurements.json`, JSON.stringify(results, null, 1));

// ---- summary across everything measured
const merge = (key) => {
  const m = new Map();
  for (const r of results) for (const [k, v] of Object.entries(r[key])) m.set(k, (m.get(k) ?? 0) + v.n ?? v);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
const top = (arr, n = 14) =>
  arr
    .slice(0, n)
    .map(([k, v]) => `${k} (${v})`)
    .join(", ");
console.log(`\n${results.length} views measured\n`);
console.log(
  "FONT SIZES px:",
  top(
    merge("fontSize").sort((a, b) => Number(a[0]) - Number(b[0])),
    30,
  ),
);
console.log("\nFONT WEIGHTS:", top(merge("fontWeight")));
console.log("\nRADII:", top(merge("radius")));
console.log("\nSHADOWS:", top(merge("shadow"), 8));
console.log(
  "\nPADDING px:",
  top(
    merge("padding").sort((a, b) => Number(a[0]) - Number(b[0])),
    30,
  ),
);
console.log(
  "\nGAP px:",
  top(
    merge("gap").sort((a, b) => Number(a[0]) - Number(b[0])),
    20,
  ),
);
console.log("\nOFF THE 4px GRID:", top(merge("offGrid"), 20));
console.log("\nTRANSITIONS:", top(merge("transitions"), 10));
console.log(
  `\nDISTINCT TEXT COLOURS: ${merge("colors").length}; DISTINCT BACKGROUNDS: ${merge("bgs").length}`,
);
const flat = (key) => [...new Set(results.flatMap((r) => r[key]))];
console.log("\nTEXT UNDER 12px:", flat("smallText").slice(0, 12));
console.log("\nSMALL TARGETS:", flat("smallTargets").slice(0, 25));
console.log(
  "\nHORIZONTAL OVERFLOW:",
  results.filter((r) => r.overflowX).map((r) => `${r.route}/${r.viewport}/${r.theme}`),
);
console.log("\nHEADING JUMPS:", [...new Set(results.flatMap((r) => r.headingOrder))].slice(0, 12));
console.log(
  "\nINPUTS WITHOUT A LABEL:",
  results
    .filter((r) => r.inputsNoLabel)
    .map((r) => `${r.route}/${r.viewport}:${r.inputsNoLabel}`)
    .slice(0, 10),
);
console.log(
  "\nPAGES WITH MORE THAN ONE h1:",
  results
    .filter((r) => r.h1 > 1)
    .map((r) => `${r.route}:${r.h1}`)
    .slice(0, 10),
);
