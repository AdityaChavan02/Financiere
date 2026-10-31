import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * Help: the top-bar icon, the Help Centre, and the "write to us" form. Nothing is sent anywhere; a message is saved on
 * this computer and marked "Waiting to send". Run on its own against a fresh database:
 *   pnpm --filter @financer/web exec playwright test help-feedback
 */
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("a household")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.help@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("a household registers and skips the guided setup", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Help Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.help@example.com");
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

test("the top-bar Help icon opens the Help Centre, and the form saves a message as waiting", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Help", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: /Help/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Write to us" }).click();

  // an empty message is refused in words
  await dialog.getByRole("button", { name: "Save message" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Write a few words");

  // markup is shown as text and never becomes markup
  const hostile = '<b>bold</b><img src=x onerror="document.title=\'pwned\'">';
  await dialog.getByLabel("Your message", { exact: true }).fill(hostile);
  await dialog.getByLabel(/Include the app version/).check();
  await dialog.getByRole("button", { name: "Save message" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Waiting to send" })).toBeVisible();
  const row = dialog.getByRole("region", { name: "Your messages" }).getByRole("listitem").first();
  await expect(row).toContainText(hostile);
  await expect(row.locator("b, img")).toHaveCount(0);
  expect(await page.title()).not.toBe("pwned");
  await expect(row).toContainText("Waiting to send");

  // the stored record carries the screen and version only because the box was ticked
  const stored = await (await page.request.get("/api/feedback")).json();
  expect(stored.messages[0]).toMatchObject({ status: "waiting", appVersion: "0.2.5", screen: "/" });

  // the whole dialog passes the accessibility scan
  const scan = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")} ${v.nodes[0]?.any[0]?.message ?? ""}`)).toEqual([]);
});

test("without the box ticked nothing about the screen is saved; a picture over 1 MB or not a picture is refused", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Help", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: /Help/ });
  await dialog.getByRole("button", { name: "Write to us" }).click();
  await dialog.getByLabel("Your message", { exact: true }).fill("Plain message, nothing attached");
  await dialog.getByRole("button", { name: "Save message" }).click();
  await expect(dialog.getByRole("status").filter({ hasNotText: /Enter sends/ }).first()).toBeVisible();
  const stored = await (await page.request.get("/api/feedback")).json();
  expect(stored.messages[0]).toMatchObject({ message: "Plain message, nothing attached", screen: "", appVersion: "" });

  const input = dialog.getByLabel("Attach a screenshot");
  await input.setInputFiles({ name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(1024 * 1024 + 10, 1) });
  await expect(dialog.getByRole("alert")).toContainText("1 MB");
  await input.setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(dialog.getByRole("alert")).toContainText("PNG or JPEG");
});

test("a message can be taken back, and Warren writes one down only after a confirm", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Help", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: /Help/ });
  await dialog.getByRole("button", { name: "Write to us" }).click();
  const list = dialog.getByRole("region", { name: "Your messages" });
  const before = await list.getByRole("listitem").count();
  await list.getByRole("button", { name: "Take back" }).first().click();
  await expect(list.getByRole("listitem")).toHaveCount(before - 1);

  // Warren: asks, prepares a card, and nothing is saved until Confirm
  const count = async () => (await (await page.request.get("/api/feedback")).json()).messages.length;
  const saved = await count();
  const chat = dialog.getByRole("region", { name: "Ask Warren for help" });
  await chat.getByLabel("What would you like to do?").fill("suggestion: let the Help window be wider on big screens");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByRole("button", { name: /Confirm/ })).toBeVisible();
  expect(await count()).toBe(saved);
  await chat.getByRole("button", { name: /Confirm/ }).click();
  await expect.poll(count).toBe(saved + 1);
  await expect(list.getByText("written with Warren")).toBeVisible();
});
