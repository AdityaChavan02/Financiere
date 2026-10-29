import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * The guided walkthroughs: offered once, each step ticks only when the real thing happens (the page opened, the server
 * confirmed the change), never from pressing a button on the card; stoppable; replayable from Help. Run on its own on a
 * fresh database:  pnpm --filter @financer/web exec playwright test walkthroughs
 */
test.describe.configure({ mode: "serial" });

const CSV = [
  "Statement of Account,,,,,",
  "Date,Narration,Chq./Ref.No.,Withdrawal Amt.,Deposit Amt.,Closing Balance",
  "01/04/26,UPI-SWIGGY-ORDER-1,0001,450.00,,99550.00",
  "02/04/26,SALARY APRIL,0002,,50000.00,149550.00",
].join("\n");

const guide = (page: Page) => page.getByTestId("guide-card");
const step = (page: Page) => page.getByTestId("guide-step");
const saved = (page: Page) =>
  page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith("financiere.walkthroughs."));
    return k ? (JSON.parse(localStorage.getItem(k) as string) as { done: string[]; offered: boolean; active: { id: string; step: number } | null }) : null;
  });

/** Every test has its own browser, so each one dismisses the first-launch offer and starts its guide from Help. */
async function startFromHelp(page: Page, title: string) {
  const offer = page.getByTestId("guide-offer");
  if (await offer.isVisible()) await offer.getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: "Help", exact: true }).first().click();
  const help = page.getByRole("dialog", { name: /Help/ });
  await help.getByRole("button", { name: "Guides" }).click();
  await help.getByRole("region", { name: "Guides" }).getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: /Start|Do it again/ }).click();
}

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("a household")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.walk@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("a household registers and skips the guided setup", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Walk Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.walk@example.com");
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

test("the tour is offered once; 'Not now' starts nothing and is remembered", async ({ page }) => {
  await page.goto("/");
  const offer = page.getByTestId("guide-offer");
  await expect(offer).toBeVisible();
  await expect(offer).toContainText("5 short guides");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: /Welcome, Asha/ })).toBeVisible();
  await expect(page.getByTestId("guide-offer")).toHaveCount(0);
  expect(await saved(page)).toMatchObject({ offered: true, active: null, done: [] });
});

test("add an account: steps tick by themselves, only for the real thing", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Help", exact: true }).first().click();
  const help = page.getByRole("dialog", { name: /Help/ });
  await help.getByRole("button", { name: "Guides" }).click();
  await expect(help.getByRole("region", { name: "Guides" }).getByRole("listitem")).toHaveCount(5);
  await help.getByRole("region", { name: "Guides" }).getByRole("listitem").filter({ hasText: "Add your first account" }).getByRole("button", { name: "Start" }).click();

  await expect(guide(page)).toContainText("step 1 of 2");
  await expect(step(page)).toHaveText("Open Accounts.");
  // pressing a button on the card does not complete a step; opening the page does
  await page.getByRole("button", { name: "Take me there" }).click();
  await expect(page).toHaveURL(/\/accounts/);
  await expect(guide(page)).toContainText("step 2 of 2");
  await expect(step(page)).toContainText("Add an account");

  // a failed attempt (no name) does not tick it
  await page.getByRole("button", { name: "Add account", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add account" }).click();
  await expect(guide(page)).toContainText("step 2 of 2");

  // the real thing: the server confirms, and the guide finishes
  await dialog.getByLabel(/^Name/).fill("HDFC Savings");
  await dialog.getByLabel("Bank or provider").fill("HDFC Bank");
  await dialog.getByLabel("Balance on the start date").fill("100000");
  await dialog.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByTestId("guide-done")).toContainText("Add your first account: done");
  await expect(page.getByTestId("guide-done")).toContainText("Next: Bring in a bank statement");
  expect(await saved(page)).toMatchObject({ done: ["add-account"], active: null });

  const scan = await new AxeBuilder({ page }).include('[data-testid="guide-done"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.nodes[0]?.any[0]?.message ?? ""}`)).toEqual([]);
});

test("import guide: parsing ticks the middle step, committing finishes it; it can be stopped and resumed", async ({ page }) => {
  const file = join(tmpdir(), "financer-e2e-walk.csv");
  writeFileSync(file, CSV);
  await page.goto("/");
  await startFromHelp(page, "Bring in a bank statement");
  await expect(step(page)).toHaveText("Open Import.");

  // stop in the middle: nothing is marked done
  await page.getByRole("button", { name: "Stop this guide" }).click();
  await expect(guide(page)).toHaveCount(0);
  expect((await saved(page))?.done).toEqual([]);

  // start again, and do it for real
  await startFromHelp(page, "Bring in a bank statement");
  await page.goto("/import");
  await expect(step(page)).toContainText("Choose your statement file");
  await page.getByRole("combobox", { name: "Account" }).click();
  await page.getByRole("option", { name: "HDFC Savings", exact: true }).click();
  await page.locator("#statement-file").setInputFiles(file);
  await expect(page.getByRole("heading", { name: "Match the columns" })).toBeVisible();
  await expect(step(page)).toContainText("Look over the rows");
  await page.getByRole("button", { name: "Review rows" }).click();
  // reviewing is not importing: the step is still waiting for the real import
  await expect(step(page)).toContainText("Look over the rows");
  await page.getByRole("button", { name: /Import 2 transactions/ }).click();
  await expect(page.getByTestId("guide-done")).toContainText("Bring in a bank statement: done");
  expect((await saved(page))?.done).toEqual(["import-statement"]);
});

test("budget guide ticks only on a real, non-zero budget", async ({ page }) => {
  await page.goto("/");
  await startFromHelp(page, "Set a budget");
  await page.getByRole("button", { name: "Take me there" }).click();
  await expect(page).toHaveURL(/plan/);
  await expect(step(page)).toContainText("Set an amount for one category");
  const cats = (await (await page.request.get("/api/categories")).json()).categories as { id: string; name: string }[];
  const groceries = cats.find((c) => c.name === "Groceries");
  const month = new Date().toLocaleDateString("en-CA").slice(0, 7);
  // through the page itself, so the guide sees it like any other change: first a budget of zero, which is not a budget
  const put = (amountMinor: string) =>
    page.evaluate(
      async ({ id, month, amountMinor }) => {
        const r = await fetch("/api/budgets", { method: "PUT", headers: { "Content-Type": "application/json", "X-Financer-CSRF": "1" }, body: JSON.stringify({ month, categoryId: id, amountMinor }) });
        return r.status;
      },
      { id: groceries?.id, month, amountMinor },
    );
  expect(await put("0")).toBe(200);
  await expect(step(page)).toContainText("Set an amount for one category");
});
