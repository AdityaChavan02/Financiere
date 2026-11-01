import { expect, test } from "@playwright/test";

/**
 * The bank step of setup: the list of banks scrolls inside its own box and the note under it never lies over the list, on a big
 * screen, a short laptop and a phone. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test onboarding-banks
 */
test("the note under the banks does not overlap the list, at three screen sizes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Banks Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.banks@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const heading = page.getByRole("heading", { name: "Which banks do you use?" });
  for (let i = 0; i < 6 && !(await heading.isVisible().catch(() => false)); i++) {
    await page.getByRole("button", { name: /^Next/ }).click({ timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(300);
  }
  await expect(heading).toBeVisible();
  const list = page.locator("fieldset", { hasText: "Banks in India" }).first();
  const note = page.getByText(/These choices only help match statements/);

  for (const size of [
    { name: "desktop", width: 1280, height: 720 },
    { name: "shortlaptop", width: 1280, height: 600 },
    { name: "phone", width: 390, height: 780 },
  ]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(200);
    await note.scrollIntoViewIfNeeded();
    const a = (await list.boundingBox())!;
    const b = (await note.boundingBox())!;
    expect(b.y, `${size.name}: the note starts below the list`).toBeGreaterThanOrEqual(a.y + a.height - 1);
    // a ticked bank opens its account types, and still does not push into the note
    await page.getByLabel("Select State Bank of India").check();
    const a2 = (await list.boundingBox())!;
    const b2 = (await note.boundingBox())!;
    expect(b2.y, `${size.name}: with a bank ticked`).toBeGreaterThanOrEqual(a2.y + a2.height - 1);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/banks-${size.name}.png` });
    await page.getByLabel("Select State Bank of India").uncheck();
  }
});
