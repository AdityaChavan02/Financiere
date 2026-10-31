import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

/**
 * The pill and the shell around it: the pill is centred in the main area and also lives in Warren's panel, the Warren page has
 * no message box of its own, the left menu cannot be collapsed and drops "Setup" once setup is done, and each person can set
 * the text size, style and weight and add a font file of their own. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test warren-pill
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

/** With SHOTS=<folder> set, the run also saves pictures of what it checked, for a person to look at. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

const login = async (page: Page) => {
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.pill@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
};

test("a household registers and finishes setup", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Pill Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.pill@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
  const made = await page.request.post("/api/accounts", {
    headers: { "X-Financer-CSRF": "1" },
    data: { name: "Cash wallet", kind: "cash", currency: "INR", openingBalanceMinor: "100000", openingDate: "2026-01-01" },
  });
  expect(made.status()).toBe(201);
});

test("once setup is done the Setup item is gone, and the menu has no collapse control", async ({ page }) => {
  await login(page);
  await page.goto("/");
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Setup", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("sidebar-toggle")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Collapse sidebar|Expand sidebar/ })).toHaveCount(0);
});

test("the pill is centred in the main area, and Warren's panel carries its own pill instead", async ({ page }) => {
  await login(page);
  await page.goto("/transactions");
  const closed = page.getByTestId("voice-pill-closed");
  await expect(closed).toBeVisible();
  const centre = async (box: { x: number; width: number } | null) => (box ? box.x + box.width / 2 : -1);
  const main = await centre(await page.locator("main#main").boundingBox());
  expect(Math.abs((await centre(await closed.boundingBox())) - main)).toBeLessThan(6);
  // it stays at the bottom of the window
  const box = await closed.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(800);

  await shot(page, "1-closed-pill");
  // opened: the add-a-file button is in the pill
  await closed.click();
  await expect(page.getByTestId("voice-pill").getByRole("button", { name: "Add a file" })).toBeVisible();
  await shot(page, "2-open-pill");
  await page.keyboard.press("Escape");

  // Warren's panel: its button looks pressed, and the pill moves into the panel
  const warren = page.getByRole("button", { name: "Open assistant" });
  await warren.click();
  await expect(page.getByRole("button", { name: "Close assistant" }).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("complementary", { name: "Assistant sidebar" }).getByTestId("voice-pill")).toBeVisible();
  await expect(page.getByTestId("voice-pill-closed")).toHaveCount(0);
  // a question typed there is answered there, step by step, in the one conversation
  await page.getByLabel("What would you like to do?").fill("how much can I spend this month");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("complementary", { name: "Assistant sidebar" }).locator('[data-turn="assistant"]').first()).toContainText(/left to spend/i, { timeout: 20_000 });
  await shot(page, "3-warren-panel");
});

test("the Warren page has no message box of its own: the pill is how it is asked, and the same conversation shows", async ({ page }) => {
  await login(page);
  await page.goto("/assistant");
  await expect(page.getByLabel("Ask a question")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Voice input (not configured yet)" })).toHaveCount(0);
  await expect(page.getByTestId("voice-pill-closed")).toBeVisible();
  await page.getByTestId("voice-pill-closed").click();
  await page.getByLabel("What would you like to do?").fill("what bills are due this week");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-turn="assistant"]').first()).toBeVisible({ timeout: 20_000 });
  await shot(page, "4-warren-page");
});

test("Ctrl+Space opens the pill and starts the microphone by itself", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  await page.addInitScript(() => {
    // a stand-in microphone: the point is that the key alone asks for it
    (window as unknown as { __mic: number }).__mic = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      (window as unknown as { __mic: number }).__mic++;
      const ctx = new AudioContext();
      return ctx.createMediaStreamDestination().stream;
    };
  });
  await login(page);
  await page.goto("/");
  await expect(page.getByTestId("voice-pill-closed")).toBeVisible();
  await page.keyboard.press("Control+Space");
  await expect(page.getByTestId("voice-pill")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __mic: number }).__mic)).toBe(1);
  await expect(page.getByRole("button", { name: "Stop the microphone" })).toBeVisible();
  // the waveform is small
  const wave = await page.getByTestId("voice-wave").boundingBox();
  expect(wave?.width ?? 999).toBeLessThanOrEqual(80);
  expect(wave?.height ?? 999).toBeLessThanOrEqual(32);
});

test("text size, style and weight apply at once, are kept for this person, and a font file of their own can be added", async ({ page }) => {
  await login(page);
  await page.goto("/settings#appearance");
  const size = page.getByLabel("Text size", { exact: true });
  await expect(size).toBeVisible();
  await size.fill("150");
  await expect.poll(() => page.evaluate(() => document.documentElement.style.fontSize)).toBe("150%");
  // everything drawn in rem grows with it
  expect(await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize))).toBeCloseTo(24, 0);
  await page.getByRole("radio", { name: "With serifs" }).click();
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--app-font"))).toContain("Georgia");
  await page.getByRole("radio", { name: "Bolder" }).click();
  await shot(page, "5-text-settings");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--font-weight-normal"))).toBe("500");
  // still there after a reload
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.fontSize)).toBe("150%");

  // a font file of the person's own: used for them, and kept in this browser
  const font = "C:/Windows/Fonts/arial.ttf";
  test.skip(!existsSync(font), "needs a font file on this computer");
  await page.getByLabel("Choose a font file").setInputFiles(font);
  await expect(page.getByRole("radio", { name: "arial" })).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--app-font"))).toContain("UserFont-");
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue("--app-font"))).toContain("UserFont-");
  // a file that is not a font is refused with a reason
  await page.getByLabel("Choose a font file").setInputFiles({ name: "notes.ttf", mimeType: "font/ttf", buffer: Buffer.from("not a font") });
  await expect(page.getByText("could not be read as a font")).toBeVisible();

  // back to standard
  await page.getByRole("button", { name: "Back to the standard text" }).click();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.fontSize)).toBe("100%");
});
