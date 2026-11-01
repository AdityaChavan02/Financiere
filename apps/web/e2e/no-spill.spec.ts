import { expect, type Page, test } from "@playwright/test";

/**
 * Nothing of one household may show in another, even in the same browser window. A asks Warren something and has a payment;
 * A signs out; B creates a household in the same window (no reload); B must see an empty Warren conversation and none of A's
 * numbers. Needs registration to be open (a second household): run on its own on a fresh database:
 *   REGISTRATION=open pnpm --filter @financer/web exec playwright test no-spill
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

const H = { "X-Financer-CSRF": "1" };

async function register(page: Page, household: string, email: string) {
  await page.getByLabel(/Household name/).fill(household);
  await page.getByLabel(/Your name/).fill("Person Test");
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  const notice = page.getByRole("checkbox", { name: /terms and the privacy notice/ });
  if (await notice.isVisible().catch(() => false)) await notice.check();
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
}

test("A has a conversation with Warren and a payment, signs out, and B starts fresh in the same window", async ({ page }) => {
  test.skip(process.env.REGISTRATION !== "open", "needs REGISTRATION=open");
  await page.goto("/");
  await register(page, "Alpha Home", "alpha.spill@example.com");
  const made = await page.request.post("/api/accounts", { headers: H, data: { name: "ALPHA-ONLY bank", kind: "bank", currency: "INR", openingBalanceMinor: "98765400", openingDate: "2026-01-01" } });
  expect(made.status()).toBe(201);
  await page.reload();

  await page.getByTestId("voice-pill-closed").click();
  await page.getByLabel("What would you like to do?").fill("what is my net worth");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-turn="assistant"]').first()).toContainText("9,87,654", { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // A signs out through the menu; nothing is reloaded from here on, so everything the page holds in memory is what B would meet
  await page.getByRole("button", { name: /Account menu for/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole("link", { name: "Create your own account" }).click();
  await register(page, "Beta Home", "beta.spill@example.com");

  // B's first look at Warren: no conversation, none of A's money
  await page.getByTestId("voice-pill-closed").click();
  await expect(page.locator('[data-turn="assistant"]')).toHaveCount(0);
  await expect(page.locator('[data-turn="user"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  const body = await page.locator("body").innerText();
  expect(body).not.toContain("ALPHA-ONLY");
  expect(body).not.toContain("9,87,654");
  // and the server agrees: B has no accounts, no conversations, no voice log lines of A
  const accounts = (await (await page.request.get("/api/accounts")).json()) as { accounts: unknown[] };
  expect(accounts.accounts).toHaveLength(0);
  const convs = (await (await page.request.get("/api/agent/conversations")).json()) as { conversations: unknown[] };
  expect(convs.conversations).toHaveLength(0);
  const log = await (await page.request.get("/api/diagnostics/voice?limit=500")).text();
  expect(log).not.toContain("net worth");
});

test("a person whose session ended is not shown the next person's page with the old one's data", async ({ page }) => {
  test.skip(process.env.REGISTRATION !== "open", "needs REGISTRATION=open");
  // B is signed in from the first test's context only if the cookie survived; sign in again to be sure
  const res = await page.request.post("/api/auth/login", { headers: H, data: { email: "beta.spill@example.com", password: "a-very-long-passphrase" } });
  expect(res.ok()).toBeTruthy();
  await page.goto("/");
  await expect(page.locator("body")).not.toContainText("ALPHA-ONLY");
  // the saved offline copy on this device belongs to B alone
  const saved = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open("financiere", 1);
        open.onerror = () => resolve("");
        open.onsuccess = () => {
          const get = open.result.transaction("cache").objectStore("cache").get("queries");
          get.onsuccess = () => resolve(JSON.stringify(get.result ?? ""));
          get.onerror = () => resolve("");
        };
      }),
  );
  expect(saved).not.toContain("ALPHA-ONLY");
});
