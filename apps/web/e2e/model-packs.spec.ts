import { expect, test } from "@playwright/test";

/**
 * The optional language and speech files are downloaded only after a plain yes. Needs an EMPTY models folder (a server with no
 * folder at all refuses downloads and shows no Download button). Run on its own on a fresh database:
 *   SPEECH_MODELS_DIR=<an empty folder> pnpm --filter @financer/web exec playwright test model-packs
 * Nothing here ever presses "Yes, download", so the test never fetches a model.
 */
test.describe.configure({ mode: "serial" });

test("a household registers and skips setup", async ({ page }) => {
  // downloading by themselves is the default and starts as soon as the app opens; this spec is about being asked first, so none is let through here
  await page.route("**/api/models/install", (route) => route.abort());
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Packs Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.packs@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page
    .getByRole("button", { name: "Skip", exact: true })
    .click({ timeout: 8000 })
    .catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  // the last step of setup offers the optional files, and asks first
  await expect(page.getByText("Language and speech files", { exact: true })).toBeVisible();
  // downloading by themselves is the default and starts the moment the app opens; this test is about being asked first
  const off = await page.request.patch("/api/settings", { headers: { "X-Financer-CSRF": "1" }, data: { set: { autoDownloadModels: false } } });
  expect(off.ok()).toBeTruthy();
  await done.click();
});

test("the card names the size and the source, and 'Not now' downloads nothing", async ({ page }) => {
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.packs@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
  // downloading by themselves is the default; this test is about being asked first, so that is switched off
  const off = await page.request.patch("/api/settings", { headers: { "X-Financer-CSRF": "1" }, data: { set: { autoDownloadModels: false } } });
  expect(off.ok()).toBeTruthy();
  const installs: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/models/install")) installs.push(r.url());
  });

  await page.goto("/settings");
  await page.locator("main").getByText("Shortcuts", { exact: true }).first().click();
  const card = page.getByText("Language and speech files", { exact: true });
  await expect(card).toBeVisible();

  // a pack that is not published says so and offers no button
  await expect(page.getByText("Not available yet.").first()).toBeVisible();

  // the first available pack asks first, naming size and source
  await page.getByRole("button", { name: "Download", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("huggingface.co")).toBeVisible();
  await expect(dialog.getByText(/\d+ MB/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Yes, download" })).toBeVisible();

  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog).toBeHidden();
  expect(installs).toEqual([]);
  // and the pack is still waiting, not downloading
  await expect(page.getByRole("button", { name: "Download", exact: true }).first()).toBeVisible();
});
