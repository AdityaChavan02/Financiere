import { expect, test } from "@playwright/test";

/**
 * The licence reminder shown in the Windows app. The server answers /api/desktop/license from what the shell checked;
 * here the answer is set by the test, so each state can be seen. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test licence-banner
 */
test.describe.configure({ mode: "serial" });

const answer = (page: import("@playwright/test").Page, body: object) =>
  page.route("**/api/desktop/license", (route) => route.fulfill({ json: body }));

test("a household registers and skips the guided setup", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Licence Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.licence@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
  await expect(page).not.toHaveURL(/\/welcome/);
});

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("a household")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.licence@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("nothing is shown for a valid licence, for no licence, or in the browser", async ({ page }) => {
  for (const body of [
    { state: "valid", daysLeft: 90, seats: 4, holder: "Asha" },
    { state: "none", daysLeft: null, seats: null, holder: "" },
    { state: "valid", daysLeft: null, seats: null, holder: "Asha" },
  ]) {
    await page.unroute("**/api/desktop/license").catch(() => undefined);
    await answer(page, body);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
    await expect(page.getByTestId("license-banner")).toHaveCount(0);
  }
});

test("in the last days it says when the licence ends, in plain words", async ({ page }) => {
  await answer(page, { state: "expiring", daysLeft: 5, seats: null, holder: "Asha" });
  await page.goto("/");
  const b = page.getByTestId("license-banner");
  await expect(b).toContainText("ends on");
  await expect(b).toContainText("in 5 days");
  await expect(b).toContainText(/\d{2}\/\d{2}\/\d{4}/);
});

test("on the last day and with one day left it reads correctly", async ({ page }) => {
  await answer(page, { state: "expiring", daysLeft: 0, seats: null, holder: "Asha" });
  await page.goto("/");
  await expect(page.getByTestId("license-banner")).toContainText("ends today");
  await page.unroute("**/api/desktop/license");
  await answer(page, { state: "expiring", daysLeft: 1, seats: null, holder: "Asha" });
  await page.goto("/");
  await expect(page.getByTestId("license-banner")).toContainText("in 1 day.");
});

test("in the grace days it says the app still works, how long for, and that the data is safe; it can be put away for today", async ({ page }) => {
  await answer(page, { state: "grace", daysLeft: -3, seats: null, holder: "Asha" });
  await page.goto("/");
  const b = page.getByTestId("license-banner");
  await expect(b).toContainText("keeps working for 11 more days");
  await expect(b).toContainText("data is safe");
  await b.getByRole("button", { name: "Hide this reminder for today" }).click();
  await expect(b).toHaveCount(0);
  await page.goto("/transactions");
  await expect(page.getByTestId("license-banner")).toHaveCount(0);
});
