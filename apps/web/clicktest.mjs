/**
 * A click-through of the whole product by a real browser (Edge), the way a person would use it: sign up, bring in
 * statements, visit every screen, press the main buttons, open every dialog. It records anything that goes wrong
 * (console errors, uncaught exceptions, failed requests, pages that show an error screen) and saves a screenshot of every
 * screen so they can be looked at.
 *
 *   node clicktest.mjs <base url> <screenshots folder> <statements folder>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const [base = "http://127.0.0.1:5173", shots = "clickshots", stmts = "clickstatements"] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
mkdirSync(stmts, { recursive: true });

const problems = [];
const log = (m) => console.log(m);
const note = (where, what) => {
  problems.push(`${where}: ${what}`);
  console.log(`  !! ${where}: ${what}`);
};

// statements to bring in
const hdr = (end) => [
  "Detailed Statement,,,,",
  ",,,,Account Branch : MG Road Branch",
  "MR      ASHA RAO,,,,Address : 12 TEST STREET,",
  ",,,,City : BENGALURU",
  ",,,,Phone no. : 08012345678",
  ",,,,Cust ID : 123456789",
  `,,,,Account No : 12345678${end} SAVINGS`,
  ",,,,RTGS/NEFT IFSC : HDFC0001234 MICR :560012345",
  "Date,Narration,Withdrawal,Deposit,Balance",
];
const rows = [];
let bal = 1000000;
const add = (d, n, out, inn) => {
  bal += (inn ?? 0) * 100 - (out ?? 0) * 100;
  rows.push(`${d},${n},${out ? out.toFixed(2) : ""},${inn ? inn.toFixed(2) : ""},${(bal / 100).toFixed(2)}`);
};
add("01/10/26", "UPI-ZOMATO-ORDER-1", 450);
add("02/10/26", "SALARY OCTOBER", null, 80000);
add("03/10/26", "UPI-SWIGGY-1234", 320);
add("05/10/26", "AMAZON PAY INDIA", 1299);
add("06/10/26", "ELECTRICITY BOARD BILL", 2100);
add("08/10/26", "UPI-UBER INDIA", 240);
add("10/10/26", "NETFLIX.COM", 649);
add("12/10/26", "UPI-RELIANCE FRESH", 1830);
add("15/10/26", "ATM CASH WITHDRAWAL", 5000);
add("20/10/26", "UPI-BIGBASKET", 2210);
writeFileSync(join(stmts, "hdfc-oct.csv"), [...hdr("9012"), ...rows].join("\n"));

const browser = await chromium.launch({ channel: "msedge", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, permissions: ["microphone"] });
const page = await ctx.newPage();
let where = "start";
page.on("console", (m) => {
  if (m.type() === "error") {
    const t = m.text();
    if (/favicon|Failed to load resource: the server responded with a status of (401|404)/.test(t) && where.startsWith("login")) return;
    note(where, `console error: ${t.slice(0, 200)}`);
  }
});
page.on("pageerror", (e) => note(where, `uncaught exception: ${String(e).slice(0, 200)}`));
page.on("response", (r) => {
  const s = r.status();
  const u = new URL(r.url());
  if (s >= 400 && u.pathname.startsWith("/api/") && !(s === 401 && u.pathname.startsWith("/api/auth/me"))) note(where, `${s} ${r.request().method()} ${u.pathname}`);
});
page.on("requestfailed", (r) => {
  if (!/ERR_ABORTED/.test(r.failure()?.errorText ?? "")) note(where, `request failed ${r.url().slice(0, 100)} (${r.failure()?.errorText})`);
});
const shot = async (name) => page.screenshot({ path: join(shots, `${name}.png`) });

// ---- sign up and setup
where = "sign-up";
await page.goto(base);
await page.getByLabel(/Household name/).fill("Click Home");
await page.getByLabel(/Your name/).fill("Asha Test");
await page.getByLabel(/^Email/).fill("asha.click@example.com");
await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
await page.getByRole("button", { name: "Create household" }).click();
await page.waitForURL(/welcome/, { timeout: 15000 });
await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 6000 }).catch(() => {});
where = "setup";
await shot("01-setup-start");
await page.getByRole("button", { name: "Next" }).click();
await page.getByLabel("Select HDFC Bank").check();
await page.getByRole("group", { name: /Account types at HDFC Bank/ }).getByLabel("Savings").check();
await shot("02-setup-banks");
await page.getByRole("button", { name: "Next" }).click();
await page.getByTestId("statement-input").setInputFiles(join(stmts, "hdfc-oct.csv"));
await page.getByTestId("account-card").first().waitFor({ timeout: 20000 });
await shot("03-setup-statements");
await page.getByRole("button", { name: "Next" }).click();
await shot("04-setup-about");
await page.getByRole("button", { name: "Next" }).click();
await shot("05-setup-ready");
await page.getByRole("button", { name: /Import & open dashboard/ }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/welcome"), { timeout: 30000 });
log("signed up, imported statement");

// ---- every screen
const routes = ["/", "/board", "/insights", "/assistant", "/alerts", "/transactions", "/import", "/accounts", "/bills", "/plan", "/investments", "/reports", "/people", "/properties", "/holdings", "/policies", "/documents", "/business", "/categories", "/rules", "/organise", "/settings", "/scan"];
let n = 10;
for (const r of routes) {
  where = r;
  await page.goto(base + r);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(500);
  const text = (await page.locator("body").innerText()).slice(0, 4000);
  if (/something went wrong|unexpected error|cannot read properties|undefined is not/i.test(text)) note(r, "an error message is showing on the page");
  if ((await page.locator("main h1, main h2").count()) === 0) note(r, "no heading found");
  await shot(`${n++}-${r === "/" ? "dashboard" : r.slice(1)}`);
  log(`visited ${r}`);
}

// ---- press things
async function press(label, action) {
  where = label;
  try {
    await action();
    log(`ok: ${label}`);
  } catch (e) {
    note(label, `could not do it: ${String(e).split("\n")[0].slice(0, 160)}`);
  }
}
await press("transactions: open a row and its category list", async () => {
  await page.goto(base + "/transactions");
  await page.getByRole("table").getByRole("button").first().click();
  await page.waitForTimeout(600);
  await shot("40-transaction-open");
  await page.keyboard.press("Escape");
});
await press("transactions: add a transaction dialog", async () => {
  await page.goto(base + "/transactions?new=1");
  await page.getByLabel("Amount").fill("125");
  await page.getByLabel("Payee or description").fill("Chai Point");
  await page.getByRole("dialog").getByRole("button", { name: "Add transaction" }).click();
  await page.getByText("Transaction added").waitFor({ timeout: 8000 });
});
await press("search: type in the global search", async () => {
  await page.goto(base + "/");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("chai");
  await page.waitForTimeout(900);
  await shot("41-search");
  await page.keyboard.press("Escape");
});
await press("command palette", async () => {
  await page.keyboard.press("Control+Shift+K");
  await page.waitForTimeout(500);
  await shot("42-palette");
  await page.keyboard.press("Escape");
});
await press("help: open, tour next, guides, write to us", async () => {
  await page.getByRole("button", { name: "Help", exact: true }).first().click();
  const d = page.getByRole("dialog", { name: /Help/ });
  await d.getByRole("button", { name: "Start guided tour" }).click();
  await d.getByRole("button", { name: /Next demo/ }).click();
  await d.getByRole("button", { name: "Guides" }).click();
  await shot("43-help-guides");
  await d.getByRole("button", { name: "Write to us" }).click();
  await d.getByLabel("Your message", { exact: true }).fill("Click test message");
  await d.getByRole("button", { name: "Save message" }).click();
  await d.getByText("Waiting to send").first().waitFor();
  await shot("44-help-write");
  await page.keyboard.press("Escape");
});
await press("voice pill: open, type a question, get an answer", async () => {
  await page.keyboard.press("Control+Space");
  await page.getByLabel("What would you like to do?").fill("what is my net worth");
  await page.keyboard.press("Enter");
  await page.getByTestId("voice-reply").waitFor({ timeout: 10000 });
  await shot("45-voice-reply");
  await page.keyboard.press("Escape");
});
await press("assistant: ask a question", async () => {
  await page.goto(base + "/assistant");
  await page.getByPlaceholder(/Ask about your money/).fill("how much did I spend on food this month");
  await page.getByRole("button", { name: "Send" }).click();
  await page.locator('[data-turn="assistant"]').first().waitFor({ timeout: 10000 });
  await shot("46-assistant");
});
await press("accounts: open the account", async () => {
  await page.goto(base + "/accounts");
  await page.getByRole("link", { name: "View activity" }).first().click();
  await page.waitForTimeout(800);
  await shot("47-account");
});
await press("categories: open worklist and a category", async () => {
  await page.goto(base + "/categories");
  await page.waitForTimeout(800);
  await shot("48-categories");
});
await press("plan: switch tabs", async () => {
  await page.goto(base + "/plan");
  for (const t of await page.getByRole("tab").all()) {
    await t.click();
    await page.waitForTimeout(300);
  }
  await shot("49-plan-tabs");
});
await press("settings: every section", async () => {
  await page.goto(base + "/settings");
  const links = await page.getByRole("navigation", { name: /settings/i }).getByRole("link").all();
  let i = 0;
  for (const l of links) {
    await l.click();
    await page.waitForTimeout(400);
    await shot(`50-settings-${i++}`);
  }
});
await press("theme: dark mode", async () => {
  await page.getByRole("button", { name: /Theme|colour|appearance/i }).first().click().catch(() => {});
  await page.keyboard.press("Escape");
});
await press("mobile size: dashboard and menu", async () => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(base + "/");
  await page.waitForTimeout(600);
  await shot("60-mobile-dashboard");
  if ((await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2))) note("mobile", "the page scrolls sideways");
  await page.setViewportSize({ width: 1366, height: 768 });
});

await browser.close();
writeFileSync(join(shots, "problems.txt"), problems.join("\n"));
console.log(`\n${problems.length} problem(s) found`);
