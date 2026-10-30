import { expect, test } from "@playwright/test";

/**
 * Every main screen in Hindi (F1.7): the heading is in Hindi, nothing runs off the side of the screen on a desktop or a phone,
 * and the headings still in English are listed so they can be translated. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test hindi-screens
 */
test.describe.configure({ mode: "serial" });

const SCREENS = [
  "/", "/transactions", "/accounts", "/plan", "/reports", "/import", "/categories", "/people", "/documents", "/business",
  "/investments", "/bills", "/rules", "/insights", "/assistant", "/alerts", "/organise", "/settings", "/holdings",
  "/policies", "/properties", "/board", "/help",
];
const DEVANAGARI = /[ऀ-ॿ]/;

test("a household registers and skips setup", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Hindi Home");
  await page.getByLabel(/Your name/).fill("Asha Hindi");
  await page.getByLabel(/^Email/).fill("asha.hindi@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
});

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("a household")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.hindi@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
  await page.addInitScript(() => localStorage.setItem("financiere.language", "hi"));
});

for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`all ${SCREENS.length} screens in Hindi on a ${label}: a Hindi heading, nothing off the side`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await page.setViewportSize(size);
    const english: string[] = [];
    const problems: string[] = [];
    for (const path of SCREENS) {
      await page.goto(path);
      const h1 = page.getByRole("heading", { level: 1 }).first();
      const seen = await h1.waitFor({ state: "visible", timeout: 15_000 }).then(() => true, () => false);
      if (!seen) {
        problems.push(`${path}: no heading`);
        continue;
      }
      const title = (await h1.innerText()).trim();
      if (!DEVANAGARI.test(title) && title !== "Warren") problems.push(`${path}: heading not in Hindi: ${title}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) problems.push(`${path}: runs ${overflow}px off the side`);
      const headings = await page.locator("main h2, main h3").allInnerTexts();
      for (const h of headings) if (/[A-Za-z]{4,}/.test(h) && !DEVANAGARI.test(h)) english.push(`${path}: ${h.trim()}`);
    }
    expect(problems, "every problem found on the screens").toEqual([]);
    // not a failure: the list the translators work from
    if (english.length) testInfo.annotations.push({ type: `headings still in English (${label})`, description: english.join(" | ") });
    console.log(`headings still in English on the ${label}: ${english.length}\n${english.join("\n")}`);
  });
}
