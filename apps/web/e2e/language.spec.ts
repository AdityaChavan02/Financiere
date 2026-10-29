import { expect, test } from "@playwright/test";

/**
 * The screens can be shown in another Indian language. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test language
 */
test.describe.configure({ mode: "serial" });

test("a household registers and skips setup", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Bhasha Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.language@example.com");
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
    data: { email: "asha.language@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("choosing Hindi changes the menu, English brings it back, and the choice is remembered", async ({ page }) => {
  await page.goto("/settings");
  await page.locator("main").getByText("Appearance", { exact: true }).first().click();
  const nav = page.locator('[aria-label="Sidebar"]');
  await expect(nav.getByText("Transactions", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /हिन्दी/ }).click();
  await expect(nav.getByText("लेनदेन", { exact: true })).toBeVisible();
  await expect(nav.getByText("Transactions", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("hi");
  await page.reload();
  await expect(page.locator('[aria-label="Sidebar"]').getByText("लेनदेन", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /English/ }).click();
  await expect(page.locator('[aria-label="Sidebar"]').getByText("Transactions", { exact: true })).toBeVisible();
});

test("Urdu is shown right to left", async ({ page }) => {
  await page.goto("/settings");
  await page.locator("main").getByText("Appearance", { exact: true }).first().click();
  await page.getByRole("radio", { name: /اردو/ }).click();
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  await page.getByRole("radio", { name: /English/ }).click();
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("ltr");
});
