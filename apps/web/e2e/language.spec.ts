import { expect, test } from "@playwright/test";

/**
 * The screens can be shown in another Indian language. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test language
 */
test.describe.configure({ mode: "serial" });

test("the first screen offers the language before anyone registers", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel(/Household name/)).toBeVisible();
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "हिन्दी" }).click();
  await expect(page.getByLabel(/घर का नाम/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("hi");
  // the choice is kept on this device
  await page.reload();
  await expect(page.getByLabel(/घर का नाम/)).toBeVisible();
  await page.getByRole("combobox", { name: "भाषा" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page.getByLabel(/Household name/)).toBeVisible();
});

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
  if (testInfo.title.startsWith("a household") || testInfo.title.startsWith("the first screen")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.language@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("choosing Hindi changes the menu, English brings it back, and the choice is remembered", async ({ page }) => {
  await page.goto("/settings");
  await page.locator("main").getByText("Appearance", { exact: true }).first().click();
  const nav = page.getByRole("complementary");
  await expect(nav.getByText("Transactions", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /हिन्दी/ }).click();
  await expect(nav.getByText("लेनदेन", { exact: true })).toBeVisible();
  await expect(nav.getByText("Transactions", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.lang)).toBe("hi");
  await page.reload();
  await expect(page.getByRole("complementary").getByText("लेनदेन", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /English/ }).click();
  await expect(page.getByRole("complementary").getByText("Transactions", { exact: true })).toBeVisible();
});

test("Urdu is shown right to left", async ({ page }) => {
  await page.goto("/settings");
  await page.locator("main").getByText("Appearance", { exact: true }).first().click();
  await page.getByRole("radio", { name: /اردو/ }).click();
  // the language words load first, then the page switches, so wait for it
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByRole("radio", { name: /English/ }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
});

test("the chosen language follows the person to another device", async ({ page, browser }, testInfo) => {
  const nav = (p: typeof page) => p.getByRole("complementary");
  await page.goto("/settings");
  await page.locator("main").getByText("Appearance", { exact: true }).first().click();
  await page.getByRole("radio", { name: /हिन्दी/ }).click();
  await expect(nav(page).getByText("लेनदेन", { exact: true })).toBeVisible();
  // it is saved on the person's profile, not only on this device
  await expect
    .poll(async () => ((await (await page.request.get("/api/user-preferences")).json()) as { preferences: { language: string | null } }).preferences.language)
    .toBe("hi");

  // a second device that has never chosen a language signs in as the same person
  const other = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const res = await other.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.language@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
  const second = await other.newPage();
  await second.goto("/");
  await expect(nav(second).getByText("लेनदेन", { exact: true })).toBeVisible();
  await other.close();

  // put English back for anything that runs after
  await page.getByRole("radio", { name: /English/ }).click();
  await expect(nav(page).getByText("Transactions", { exact: true })).toBeVisible();
  await expect
    .poll(async () => ((await (await page.request.get("/api/user-preferences")).json()) as { preferences: { language: string | null } }).preferences.language)
    .toBe("en");
});
