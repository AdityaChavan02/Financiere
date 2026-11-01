import { expect, type Page, test } from "@playwright/test";

/**
 * Choosing a category for one payment puts the rest of that payee there too, however the bank wrote the line (the case that
 * started this: three UPI lines and one card-machine line for the same person). Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test category-carry
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

const H = { "X-Financer-CSRF": "1" };
const UPI_1 = "UPI-SETH TARACHAND RAMNA-**********************1365@INDIANBK-IDIBOOON012-827056548";
const UPI_2 = "UPI-SETH TARACHAND RAMNA-**********************1365@INDIANBK-IDIB000N012-946235100";
const SWIPE = "UPI-SETH TARACHAND RAMNA-MSWIPE.1400011226001365@INDIANBK-IDIB000N012-3245678";

const login = async (page: Page) => {
  const res = await page.request.post("/api/auth/login", { headers: H, data: { email: "asha.carry@example.com", password: "a-very-long-passphrase" } });
  expect(res.ok()).toBeTruthy();
};

test("a household registers and has the four payments", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Carry Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.carry@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
  const acct = (await (await page.request.post("/api/accounts", { headers: H, data: { name: "Savings", kind: "bank", currency: "INR", openingBalanceMinor: "100000000", openingDate: "2026-01-01" } })).json()).account.id;
  for (const [payee, day, amt] of [[UPI_1, "16", "-330000"], [UPI_2, "14", "-250000"], [UPI_2, "13", "-250000"], [SWIPE, "09", "-250000"]] as const) {
    const r = await page.request.post("/api/transactions", { headers: H, data: { accountId: acct, postedOn: `2026-10-${day}`, amountMinor: amt, payee } });
    expect(r.status()).toBe(201);
  }
});

test("choosing Health for one payment puts the other three there too, with an Undo", async ({ page }) => {
  await login(page);
  await page.goto("/transactions");
  const health = (await (await page.request.post("/api/categories", { headers: H, data: { name: "Health care", kind: "expense", parentId: null } })).json()).id;
  await page.reload();
  await page.getByPlaceholder(/Search payee or note/).fill("seth");
  // the search is applied a moment after typing, and the list is drawn again then
  await page.waitForURL(/q=seth/);
  await page.waitForLoadState("networkidle");
  const rows = page.getByRole("row").filter({ hasText: "Seth Tarachand Ramna" });
  await expect(rows).toHaveCount(4);
  // none has a category yet
  await expect(page.getByText("Health care")).toHaveCount(0);

  // choose Health for the first one, the way a person does
  await page.getByRole("combobox", { name: /Assign category for Seth Tarachand Ramna/ }).first().click();
  await page.getByRole("option", { name: "Health care" }).click();

  // the message says what else moved, and offers the way back
  const toast = page.getByText(/Also put 3 other payments to Seth Tarachand Ramna in that category/);
  await expect(toast).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  // all four rows are now in Health, the other three marked as following the choice (including the card-machine one)
  await expect(rows.getByText("Health care")).toHaveCount(4);
  await expect(rows.getByText("same payee")).toHaveCount(3);
  await expect(rows.getByText("you chose")).toHaveCount(1);
  // and the next one that arrives is put there at once, whichever way it is written
  const plain = await page.request.post("/api/transactions", { headers: H, data: { accountId: (await (await page.request.get("/api/accounts")).json()).accounts[0].id, postedOn: "2026-10-31", amountMinor: "-100000", payee: "SETH TARACHAND RAMNA" } });
  const made = (await plain.json()).transaction;
  expect(made.categoryId).toBe(health);

  // undo puts the three back as they were: the one chosen by hand stays, and so does the one that arrived after (what the app
  // learned from the choice is kept; only the carried rows go back)
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Put back as they were")).toBeVisible();
  await expect(rows.getByText("Health care")).toHaveCount(2);
  await expect(rows.getByText("Needs a category")).toHaveCount(3);
});
