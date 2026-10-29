import { expect, test } from "@playwright/test";

/**
 * Deleting a transaction can be undone from the message that appears. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test delete-undo
 */
test.describe.configure({ mode: "serial" });

test("a household registers, skips setup, and has an account with a transaction", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Undo Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.undo@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
  const acc = await page.request.post("/api/accounts", {
    headers: { "X-Financer-CSRF": "1" },
    data: { name: "Cash wallet", kind: "cash", currency: "INR", openingBalanceMinor: "100000", openingDate: "2026-01-01" },
  });
  expect(acc.status()).toBe(201);
  const accountId = (await acc.json()).account.id;
  const tx = await page.request.post("/api/transactions", {
    headers: { "X-Financer-CSRF": "1" },
    data: { accountId, postedOn: "2026-06-01", amountMinor: "-45000", payee: "Undo Me Cafe", memo: "" },
  });
  expect(tx.status()).toBe(201);
});

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("a household")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.undo@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("delete, then Undo from the message: the transaction and the balance come back", async ({ page }) => {
  await page.goto("/transactions");
  const row = page.getByRole("table").getByRole("button", { name: "Undo Me Cafe" });
  await expect(row).toBeVisible();
  const balanceBefore = (await (await page.request.get("/api/accounts")).json()).accounts[0].balanceMinor;
  await row.click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("dialog").filter({ hasText: "Delete this transaction?" })).toContainText("undo it");
  await page.getByRole("dialog").filter({ hasText: "Delete this transaction?" }).getByRole("button", { name: "Delete" }).click();
  const toast = page.getByText("Transaction deleted");
  await expect(toast).toBeVisible();
  await expect(page.getByRole("table").getByRole("button", { name: "Undo Me Cafe" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Put back")).toBeVisible();
  await expect(page.getByRole("table").getByRole("button", { name: "Undo Me Cafe" })).toBeVisible();
  expect((await (await page.request.get("/api/accounts")).json()).accounts[0].balanceMinor).toBe(balanceBefore);
});
