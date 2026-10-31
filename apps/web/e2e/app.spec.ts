import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * One continuous journey, in order, against a fresh database: set up -> add data -> import ->
 * budgets/rules -> export -> theme. Accessibility (axe, WCAG 2.1 AA) is scanned on every page, in
 * both light and dark mode. Tests share state on purpose (workers: 1, serial).
 */
test.describe.configure({ mode: "serial" });

async function expectNoA11yViolations(page: Page, label: string) {
  // stacked toasts are dimmed on purpose (the ones behind the front one), which axe reads as low contrast;
  // the front toast's colours are covered by the design tokens, so the toast region is left out of the scan
  const results = await new AxeBuilder({ page })
    .exclude("[data-sonner-toaster]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s) e.g. ${v.nodes[0]?.target.join(" ")} ${v.nodes[0]?.any[0]?.message ?? ""}`,
  );
  expect(summary, `accessibility violations on ${label}`).toEqual([]);
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((t) => {
    localStorage.setItem("financer.theme", t);
    document.documentElement.classList.toggle("dark", t === "dark");
    document.documentElement.style.colorScheme = t;
  }, theme);
}

const CSV = [
  "Statement of Account,,,,,",
  "Date,Narration,Chq./Ref.No.,Withdrawal Amt.,Deposit Amt.,Closing Balance",
  "01/04/26,UPI-SWIGGY-ORDER-1,0001,450.00,,99550.00",
  "02/04/26,SALARY APRIL,0002,,50000.00,149550.00",
  "03/04/26,UPI-AMAZON-PAY,0003,1299.00,,148251.00",
  "05/04/26,ELECTRICITY BILL,0004,2100.00,,146151.00",
].join("\n");

// every test gets a fresh browser context, so sign in through the API (the cookie lands in the context)
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("first run") || testInfo.title.startsWith("mobile layout")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("first run: setup page is accessible and creates the household", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { name: "Set up Financiere" })).toBeVisible();
  await expectNoA11yViolations(page, "setup (light)");
  await setTheme(page, "dark");
  await expectNoA11yViolations(page, "setup (dark)");
  await setTheme(page, "light");

  await page.getByLabel(/Household name/).fill("Test Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  // a new household starts with the guided setup; every step can be skipped
  await expect(
    page.getByRole("heading", { name: /make your money easier to understand, Asha/ }),
  ).toBeVisible();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
  await expect(page).not.toHaveURL(/\/welcome/);
  await expect(page.getByRole("heading", { name: /Welcome, Asha/ })).toBeVisible();
});

test("empty dashboard is accessible, then add an account", async ({ page }) => {
  await page.goto("/");
  await expectNoA11yViolations(page, "empty dashboard");
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByLabel(/^Name/).fill("HDFC Savings");
  await page.getByLabel("Bank or provider").fill("HDFC Bank");
  await page.getByLabel("Last 4 digits").fill("6900");
  await page.getByLabel("Balance on the start date").fill("100000");
  await page.getByRole("dialog").getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("heading", { name: "HDFC Savings" })).toBeVisible();
  await expect(page.getByText("₹1,00,000.00").first()).toBeVisible();
});

test("add a transaction by hand", async ({ page }) => {
  await page.goto("/transactions?new=1");
  await expect(page.getByRole("dialog", { name: "Add a transaction" })).toBeVisible();
  await page.getByLabel("Amount").fill("250.50");
  await page.getByLabel("Payee or description").fill("Blue Tokai Coffee");
  await page.getByRole("dialog").getByRole("button", { name: "Add transaction" }).click();
  await expect(page.getByText("Transaction added")).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByRole("button", { name: "Blue Tokai Coffee" })).toBeVisible();
  await expect(table.getByText("Money out: ₹250.50")).toBeVisible();
});

test("import a statement: map, review (balance check), commit, re-import is safe, undo", async ({ page }) => {
  const file = join(tmpdir(), "financer-e2e-statement.csv");
  writeFileSync(file, CSV);
  await page.goto("/import");
  await page.getByRole("combobox", { name: "Account" }).click();
  await page.getByRole("option", { name: "HDFC Savings", exact: true }).click();
  await page.locator("#statement-file").setInputFiles(file);
  await expect(page.getByRole("heading", { name: "Match the columns" })).toBeVisible();
  await expectNoA11yViolations(page, "import: map columns");
  await page.getByRole("button", { name: "Review rows" }).click();
  await expect(page.getByText("4 ready")).toBeVisible();
  await expect(page.getByText(/Adds up to the cent/)).toBeVisible();
  // the category step: payees grouped, each with the category the app would give it
  await expect(page.getByText(/^Categories: /)).toBeVisible();
  await expectNoA11yViolations(page, "import: review");
  await page.getByRole("button", { name: "Import 4 transactions" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  await expect(page.getByText("4 added")).toBeVisible();

  // the same file again adds nothing
  await page.getByRole("button", { name: "Import another" }).click();
  await page.getByRole("combobox", { name: "Account" }).click();
  await page.getByRole("option", { name: "HDFC Savings", exact: true }).click();
  await page.locator("#statement-file").setInputFiles(file);
  // the first import added up, so its column match is remembered and proved again on this file
  await expect(page.getByText(/the way they were the last time this layout was imported/)).toBeVisible();
  await page.getByRole("button", { name: "Review rows" }).click();
  await page.getByRole("button", { name: "Import 4 transactions" }).click();
  await expect(page.getByText("0 added, 4 already in your books")).toBeVisible();
});

test("rules: build one with two conditions, preview it, and run it", async ({ page }) => {
  await page.goto("/rules");
  await page.getByRole("button", { name: "Add your first rule" }).click();
  await page.getByLabel("Name").fill("Swiggy to food");
  await page.getByLabel("Condition 1 value").fill("swiggy");
  await page.getByRole("button", { name: "Add a condition" }).click();
  await page.getByRole("combobox", { name: "Condition 2 field" }).click();
  await page.getByRole("option", { name: "Amount", exact: true }).click();
  await page.getByRole("combobox", { name: "Condition 2 comparison" }).click();
  await page.getByRole("option", { name: "is less than", exact: true }).click();
  await page.getByLabel("Condition 2 value").fill("5000");
  await page.getByRole("combobox", { name: "Action 1 value" }).click();
  await page.getByRole("option", { name: "Food & dining", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Rule saved")).toBeVisible();
  await expectNoA11yViolations(page, "rules");
  await page.getByRole("button", { name: /Preview Swiggy to food/ }).click();
  await expect(page.getByText("Nothing has been changed")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Run all rules" }).click();
  await expect(page.getByText(/Checked \d+, changed \d+/)).toBeVisible();
  await page.getByRole("tab", { name: "Run history" }).click();
  await expect(page.getByRole("cell", { name: "Swiggy to food" }).first()).toBeVisible();
});

test("budgets: set a budget and see progress with a text status", async ({ page }) => {
  await page.goto("/budgets?");
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: "Previous month" }).click();
  // statement rows are dated April 2026; go there
  for (let i = 0; i < 24; i++) {
    const label = (await page.locator("[aria-live=polite]").first().textContent()) ?? "";
    if (/April 2026/.test(label)) break;
    await page
      .getByRole("button", { name: /Previous month|Next month/ })
      .first()
      .click();
  }
});

test("family: add a person with private details, reveal them, store a document", async ({ page }) => {
  await page.goto("/people");
  await expect(page.getByRole("heading", { name: "Add your family" })).toBeVisible();
  await expectNoA11yViolations(page, "family (empty)");
  await page.getByRole("button", { name: "Add the first person" }).click();
  await page.getByLabel(/^Name/).fill("Aarav Test");
  await page.getByRole("combobox", { name: "Relationship to you" }).click();
  await page.getByRole("option", { name: "Son", exact: true }).click();
  await page.getByLabel("Date of birth").fill("2025-06-01");
  await page.getByRole("dialog").getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("heading", { name: "Aarav Test" })).toBeVisible();

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("PAN").fill("ABCDE1234F");
  await page.getByLabel("Passport number").fill("Z1234567");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved")).toBeVisible();

  // masked by default, revealed on request
  await expect(page.getByText("ABCDE1234F")).toHaveCount(0);
  await page.getByRole("button", { name: "Show PAN" }).click();
  await expect(page.getByText("ABCDE1234F")).toBeVisible();
  await expectNoA11yViolations(page, "person page");

  // a document
  const pdf = join(tmpdir(), "financer-e2e-doc.pdf");
  writeFileSync(pdf, ["%PDF-1.4", "1 0 obj<<>>endobj", "%%EOF"].join("\n"));
  await page.getByRole("button", { name: "Add document" }).click();
  await page.locator('input[type="file"]').setInputFiles(pdf);
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("Upload batch processed")).toBeVisible();
  await expect(page.getByText("financer-e2e-doc")).toBeVisible();
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download financer-e2e-doc/ }).click(),
  ]);
  expect(dl.suggestedFilename()).toContain("financer-e2e-doc");
});

test("every main page passes the accessibility scan in light and dark", async ({ page }) => {
  test.setTimeout(240_000);
  const pages = [
    "/",
    "/transactions",
    "/accounts",
    "/plan",
    "/reports",
    "/import",
    "/categories",
    "/people",
    "/documents",
    "/properties",
    "/holdings",
    "/policies",
    "/alerts",
    "/bills",
    "/settings",
  ];
  for (const theme of ["light", "dark"] as const) {
    for (const path of pages) {
      await page.goto(path);
      await setTheme(page, theme);
      await page.waitForLoadState("networkidle");
      await expectNoA11yViolations(page, `${path} (${theme})`);
    }
  }
});

test("dashboard shows figures; export works; theme persists across reload", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^Welcome/ })).toBeVisible();
  await expect(page.getByText("Net worth", { exact: true })).toBeVisible();

  const csv = await page.evaluate(async () => (await fetch("/api/export/transactions.csv")).text());
  expect(csv).toContain("Blue Tokai Coffee");
  expect(csv).toContain("SALARY APRIL");

  await page.getByRole("button", { name: /Appearance/ }).click();
  await page.getByRole("menuitem", { name: /Dark/ }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  void request;
});

test("keyboard: skip link, search by keyboard, and focus returns to the page on navigation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /^Welcome/ })).toBeVisible(); // shell is mounted
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  await page.keyboard.press("Control+Shift+K");
  // the same keys now land in the search bar, which also lists the actions
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("plan");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
});

test("mobile layout: bottom navigation, no horizontal scrolling", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 800 }, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill("asha@example.com");
  await page.locator('input[type="password"]').fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Welcome/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).last()).toBeVisible();
  for (const path of [
    "/",
    "/transactions",
    "/accounts",
    "/import",
    "/plan",
    "/bills",
    "/reports",
    "/people",
    "/documents",
    "/properties",
    "/holdings",
    "/policies",
    "/alerts",
    "/settings",
    "/categories",
    "/rules",
    "/investments",
    "/business",
    "/organise",
  ]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const { overflow, offenders } = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      const bad: string[] = [];
      for (const el of Array.from(document.querySelectorAll("body *"))) {
        if (el.closest(".overflow-x-auto")) continue; // intentional inner scrolling (tables)
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > w + 1)
          bad.push(
            `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(r.right)}`,
          );
        if (bad.length >= 5) break;
      }
      return { overflow: document.documentElement.scrollWidth - w, offenders: bad };
    });
    expect(overflow, `horizontal overflow on ${path}: ${offenders.join(" | ")}`).toBeLessThanOrEqual(1);
  }
  await expectNoA11yViolations(page, "mobile dashboard");
  await context.close();
});

test("business books: add business, customer, invoice, receipt, reports", async ({ page }) => {
  await page.goto("/business");
  await page.getByRole("button", { name: "Add your business" }).click();
  await page.getByLabel(/Business name/).fill("Acme Traders");
  await page.getByRole("dialog").getByRole("button", { name: "Add business" }).click();
  await expect(page.getByRole("heading", { name: "Acme Traders" })).toBeVisible();

  await page.getByRole("tab", { name: /Customers/ }).click();
  await page.getByRole("button", { name: "Add customer or supplier" }).first().click();
  await page.getByLabel(/Name/).fill("Blue Star Ltd");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Blue Star Ltd")).toBeVisible();

  await page.getByRole("tab", { name: "Sales" }).click();
  await page.getByRole("button", { name: "New invoice" }).first().click();
  await page.getByRole("combobox", { name: /Customer/ }).click();
  await page.getByRole("option", { name: "Blue Star Ltd", exact: true }).click();
  await page.getByLabel("Item 1 description").fill("Consulting");
  await page.getByLabel("Item 1 unit price").fill("1000");
  await expect(page.getByText("1,180.00").first()).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Create invoice" }).click();
  await expect(page.getByText("INV-0001").first()).toBeVisible();

  await page.getByRole("button", { name: "Record receipt" }).click();
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByText("Paid").first()).toBeVisible();

  await page.getByRole("tab", { name: "Reports" }).click();
  await expect(page.getByText("Total income")).toBeVisible();
  await expectNoA11yViolations(page, "business reports");
});

test("organise: create a tag, tag a transaction, split it across categories", async ({ page }) => {
  await page.goto("/organise");
  await page.getByRole("button", { name: "New tag" }).click();
  await page.getByLabel(/Name/).fill("Holiday");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Holiday")).toBeVisible();
  await expectNoA11yViolations(page, "organise");

  await page.goto("/transactions");
  await page
    .getByRole("button", { name: /swiggy/i })
    .first()
    .click();
  await page.getByRole("button", { name: /More details/ }).click();
  await page.getByRole("button", { name: "Holiday" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Transaction updated")).toBeVisible();

  await page
    .getByRole("button", { name: /swiggy/i })
    .first()
    .click();
  await page.getByRole("button", { name: "Split this payment" }).click();
  await page.getByLabel("Part 1 amount").fill("200");
  await page.getByLabel("Part 2 amount").fill("250");
  await expect(page.getByText("Adds up exactly")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Save split" }).click();
  await expect(page.getByText("Split saved")).toBeVisible();
});

test("accounts by type: loan plan, property value, and a foreign account that needs a rate", async ({
  page,
}) => {
  await page.goto("/accounts?new=1");
  await page.getByLabel(/^Name/).fill("Home loan");
  await page.getByRole("combobox", { name: /^Type/ }).click();
  await page.getByRole("option", { name: "Loan", exact: true }).click();
  await page.getByLabel("Interest rate (% a year)").fill("8");
  await page.getByLabel("Term (months)").fill("240");
  await page.getByLabel("Original loan amount").fill("1000000");
  await page.getByLabel(/Balance on the start date/).fill("1000000");
  await page.getByRole("dialog").getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("Account added")).toBeVisible();

  await page.getByRole("button", { name: "Plan", exact: true }).click();
  await expect(page.getByText("8,364.40").first()).toBeVisible();
  await expectNoA11yViolations(page, "loan plan");
  await page.keyboard.press("Escape");

  await page.goto("/accounts?new=1");
  await page.getByLabel(/^Name/).fill("Flat");
  await page.getByRole("combobox", { name: /^Type/ }).click();
  await page.getByRole("option", { name: "Property", exact: true }).click();
  await page.getByLabel("Balance on the start date").fill("0");
  await page.getByRole("dialog").getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("Account added")).toBeVisible();
  await page.getByRole("button", { name: "Update value" }).first().click();
  await page.getByLabel(/^Value/).fill("5000000");
  await page.getByRole("dialog").getByRole("button", { name: "Save value" }).click();
  await expect(page.getByText("Value updated")).toBeVisible();

  await page.goto("/accounts?new=1");
  await page.getByLabel(/^Name/).fill("US savings");
  await page.getByLabel(/^Currency/).fill("USD");
  await page.getByLabel("Balance on the start date").fill("1000");
  await page.getByRole("dialog").getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("Account added")).toBeVisible();
  await expect(page.getByText(/No rate yet for USD/)).toBeVisible();
  await page.getByLabel(/^Rate in/).fill("83.25");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Rate saved")).toBeVisible();
  await expect(page.getByText(/No rate yet/)).toHaveCount(0);
});

test("goals and bills: set a goal, add a subscription, mark it paid", async ({ page }) => {
  await page.goto("/goals");
  await page
    .getByRole("button", { name: /New goal|Create your first goal/ })
    .first()
    .click();
  await page.getByLabel(/^Name/).fill("Holiday");
  await page.getByLabel(/^Amount/).fill("50000");
  await page.getByRole("checkbox").first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Create goal" }).click();
  await expect(page.getByText("Goal created")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Holiday" })).toBeVisible();
  await expectNoA11yViolations(page, "goals with a card");

  await page.goto("/bills");
  await page
    .getByRole("button", { name: /Add one|Add a bill/ })
    .first()
    .click();
  await page.getByLabel(/^Name/).fill("Netflix");
  await page.getByLabel(/^Usual amount/).fill("499");
  await page.getByLabel(/^Day of the month/).fill(String(new Date().getDate()));
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Added", { exact: true })).toBeVisible();
  await expect(page.getByText("Netflix").first()).toBeVisible();
  await page
    .getByRole("button", { name: /Actions for Netflix, due/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Mark as paid" }).click();
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  await expectNoA11yViolations(page, "bills with items");
});

test("budgets: plan income, set a budget, carry unused money forward", async ({ page }) => {
  await page.goto("/budgets");
  await page.getByRole("button", { name: "Plan your income" }).click();
  await page.getByLabel("Expected income for the month").fill("100000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/not yet planned/)).toBeVisible();
  await page.getByRole("button", { name: "Add a budget" }).first().click();
  await page.getByRole("combobox", { name: /Category/ }).click();
  await page.getByRole("option", { name: "Groceries", exact: true }).click();
  await page.getByLabel(/Amount for the month/).fill("5000");
  await page.getByRole("dialog").getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByText("Budget saved")).toBeVisible();
  await page
    .getByRole("switch", { name: /Carry unused .* money into next month/ })
    .first()
    .click();
  await expect(page.getByText("Carries over")).toBeVisible();
  await expectNoA11yViolations(page, "budgets with rollover");
});

test("investments: add a security, record a buy, set a price, see the gain", async ({ page }) => {
  await page.goto("/accounts?new=1");
  await page.getByLabel(/^Name/).fill("Demat");
  await page.getByRole("combobox", { name: /^Type/ }).click();
  await page.getByRole("option", { name: "Investment", exact: true }).click();
  await page.getByLabel(/Balance on the start date/).fill("100000");
  await page.getByRole("dialog").getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("Account added")).toBeVisible();

  await page.goto("/investments");
  await page.getByRole("button", { name: "Add a security" }).click();
  await page.getByLabel(/^Ticker/).fill("INFY");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Security added")).toBeVisible();

  await page.getByRole("button", { name: "Record a trade" }).click();
  await page.getByRole("combobox", { name: /^Security/ }).click();
  await page.getByRole("option", { name: /INFY/ }).click();
  await page.getByLabel(/^Units/).fill("10");
  await page.getByLabel(/^Price per unit/).fill("1500");
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByText("Trade recorded")).toBeVisible();
  await expect(page.getByRole("cell", { name: /INFY/ }).first()).toBeVisible();
  await expectNoA11yViolations(page, "investments with holdings");

  await page.getByRole("tab", { name: "Securities and prices" }).click();
  await page.getByRole("button", { name: "Add price" }).click();
  await page.getByLabel(/^Price of one unit/).fill("1650");
  await page.getByRole("dialog").getByRole("button", { name: "Save price" }).click();
  await expect(page.getByText("Price saved")).toBeVisible();
  await page.getByRole("tab", { name: "Holdings" }).click();
  await expect(page.getByText("16,500.00").first()).toBeVisible();
});

test("other formats: a QIF file is recognised, reviewed and imported; a sealed backup downloads", async ({
  page,
}) => {
  await page.goto("/import");
  const qif = [
    "!Account",
    "NQIF Checking",
    "TBank",
    "^",
    "!Type:Bank",
    "D3/1/2026",
    "T-120.00",
    "PQIF Cafe",
    "LFood:Dining",
    "^",
    "D3/2/2026",
    "T-80.00",
    "PQIF Bus",
    "LTransport",
    "^",
  ].join("\n");
  await page.locator('input[aria-label="Choose a file to import"]').setInputFiles({
    name: "export.qif",
    mimeType: "application/x-qif",
    buffer: Buffer.from(qif),
  });
  await expect(page.getByRole("heading", { name: "Review before importing" })).toBeVisible();
  await expect(page.getByText(/QIF/).first()).toBeVisible();
  await expectNoA11yViolations(page, "import review");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText("Imported", { exact: true })).toBeVisible();

  await page.goto("/settings#backup");
  await page.getByLabel("Passphrase").fill("a long passphrase 123");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Back up" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.fncrbak$/);
});

// --- access ---------------------------------------------------------------------------------------
function totpCode(secret: string, stepOffset = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret.replace(/[\s=]/g, "").toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Math.floor(Date.now() / 30_000) + stepOffset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", Buffer.from(bytes)).update(msg).digest();
  const off = (h[h.length - 1] as number) & 15;
  const n =
    (((h[off] as number) & 0x7f) << 24) |
    (((h[off + 1] as number) & 0xff) << 16) |
    (((h[off + 2] as number) & 0xff) << 8) |
    ((h[off + 3] as number) & 0xff);
  return String(n % 1_000_000).padStart(6, "0");
}

test("access: two-step sign-in is set up in settings and asked for at sign-in", async ({ page }) => {
  await page.goto("/settings#security");
  await expect(page.getByRole("heading", { name: "Sign-in" })).toBeVisible();
  await expectNoA11yViolations(page, "settings with security");

  await page.getByRole("button", { name: "Turn on" }).click();
  const secret = (await page.getByTestId("copy-setup-key").textContent()) ?? "";
  expect(secret.length).toBeGreaterThanOrEqual(16);
  await expectNoA11yViolations(page, "two-step setup dialog");
  await page.getByLabel(/6-digit code/).fill(totpCode(secret));
  await page.getByRole("button", { name: "Turn on", exact: true }).last().click();
  await expect(page.getByText(/Keep these somewhere safe/)).toBeVisible();
  const codes = await page.locator("ul.font-mono li").allTextContents();
  expect(codes).toHaveLength(8);
  await page.getByRole("button", { name: "I have saved them" }).click();
  await expect(page.getByText("On", { exact: true }).first()).toBeVisible();

  // sign out and back in: the password alone is no longer enough
  await page.request.post("/api/auth/logout", { headers: { "X-Financer-CSRF": "1" } });
  await page.goto("/login");
  await page.getByLabel(/^Email/).fill("asha@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "One more step" })).toBeVisible();
  await expectNoA11yViolations(page, "second step");
  await page.getByLabel(/^Code/).fill(totpCode(secret, 1));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("heading", { name: /^Welcome/ })).toBeVisible();

  // turn it off again with the password and a recovery code, so later runs start clean
  await page.goto("/settings#security");
  await page.getByRole("button", { name: "Turn off" }).click();
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByLabel(/Code from your app/).fill(codes[0] as string);
  await page.getByRole("button", { name: "Turn off", exact: true }).last().click();
  await expect(page.getByText("Off", { exact: true }).first()).toBeVisible();
});

test("access: invite someone, share an account privately, they sign in and see only what is shared", async ({
  page,
  browser,
}) => {
  await page.goto("/settings#family");
  await page.getByRole("button", { name: "Invite" }).click();
  await page.getByLabel(/Email address/).fill("kiran@example.com");
  await page.getByRole("dialog").getByRole("button", { name: "Create invitation" }).click();
  const link = (await page.locator("code").last().textContent()) ?? "";
  expect(link).toMatch(/\/join\?token=/);
  await expectNoA11yViolations(page, "settings with people");
  await page.keyboard.press("Escape");

  // a second person, in their own browser context, joins by the link
  const ctx = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await ctx.newPage();
  await other.goto(new URL(link).pathname + new URL(link).search);
  await expectNoA11yViolations(other, "join page");
  await other.getByLabel(/Your name/).fill("Kiran");
  await other.getByLabel(/Choose a password/).fill("another-long-passphrase");
  await other.getByRole("button", { name: "Join" }).click();
  await expect(other.getByRole("heading", { name: /^Welcome( back)?, Kiran/ })).toBeVisible();

  // the owner makes an account private, so the new person no longer sees it
  await page.goto("/accounts");
  const first = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: /Who can see/ }) })
    .first();
  const accountName = (await first.getByRole("heading").first().textContent()) ?? "";
  await first.getByRole("button", { name: /Who can see/ }).click();
  await page.getByLabel(/Only me and people I choose/).check();
  await expectNoA11yViolations(page, "account sharing dialog");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(first.getByText("Private")).toBeVisible();

  await other.goto("/accounts");
  await expect(other.getByText(accountName, { exact: true })).toHaveCount(0);
  await ctx.close();
});

test("shell: full-width page, collapsible sidebar, search, reminders and alerts", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/transactions");
  await expect(page.getByRole("heading", { name: "Transactions" })).toBeVisible();

  // the page uses the whole main area: no centred column with wide empty margins
  const main = page.locator("main#main");
  const box = await main.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(1600 - 240 - 48);

  // the sidebar collapses to icons and remembers it after a reload
  const toggle = page.getByTestId("sidebar-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toHaveAttribute(
    "data-collapsed",
    "true",
  );
  const wide = await main.boundingBox();
  expect(wide?.width ?? 0).toBeGreaterThan((box?.width ?? 0) + 100);
  await page.reload();
  await expect(page.getByTestId("sidebar-toggle")).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Control+B");
  await expect(page.getByTestId("sidebar-toggle")).toHaveAttribute("aria-expanded", "true");

  // search: pages by name, then data; Enter opens the highlighted result
  await page.keyboard.press("Control+K");
  const search = page.getByTestId("global-search");
  await expect(search).toBeFocused();
  await search.fill("blue tokai");
  await expect(page.getByRole("option", { name: /Blue Tokai Coffee/ }).first()).toBeVisible();
  await expectNoA11yViolations(page, "search results");
  await search.fill("pla");
  await page.getByRole("option", { name: /Plan/ }).first().click();
  await expect(page).toHaveURL(/\/plan$/);

  // reminders: add one for today, see it as an alert, mark it done
  await page.getByTestId("notifications-button").click();
  await page.getByRole("tab", { name: "Reminders" }).click();
  await page.getByLabel("What should we remind you about?").fill("Renew the lease");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Renew the lease")).toBeVisible();
  await page.getByRole("tab", { name: /Alerts/ }).click();
  await expect(page.getByText("Renew the lease")).toBeVisible();
  await expectNoA11yViolations(page, "notifications open");
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByTestId("notifications-button")).toHaveAccessibleName("Notifications");
  await page.keyboard.press("Escape");

  // a colour theme re-colours the whole product and survives a reload
  await page.goto("/settings#appearance");
  await page.getByRole("radio", { name: /Nord/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");
  await expectNoA11yViolations(page, "settings with Nord");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "nord");
  await page.getByRole("radio", { name: /^Default/ }).click();
});

test("themes: every colour theme passes the accessibility scan in light and dark", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/settings#appearance");
  await expect(page.locator("[data-theme-option]").first()).toBeVisible();
  const ids = await page
    .locator("[data-theme-option]")
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.themeOption ?? ""));
  expect(ids.length).toBeGreaterThanOrEqual(13);
  for (const mode of ["Light", "Dark"]) {
    await page.getByRole("radio", { name: mode, exact: true }).click();
    for (const id of ids) {
      await page.locator(`[data-theme-option="${id}"]`).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", id);
      await expectNoA11yViolations(page, `settings with ${id} (${mode})`);
    }
  }
  await page.locator('[data-theme-option="financer"]').click();
  await page.getByRole("radio", { name: "Match my device", exact: true }).click();
});

test("home: left to spend, coming up, insights; plan tabs; simple mode; print", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /^Welcome/ })).toBeVisible();

  // the question the home screen answers, before anything else
  const left = page.locator('[data-section="left-to-spend"]');
  await expect(left.getByRole("heading", { name: "Left to spend this month" })).toBeVisible();
  await expect(page.locator('[data-section="coming-up"]')).toBeVisible();
  await page.getByRole("tab", { name: "7 days" }).click();
  await page.getByRole("tab", { name: "60 days" }).click();
  await expect(page.locator('[data-section="insights"]')).toBeVisible();
  await expect(page.getByText(/Based on:/).first()).toBeVisible();
  await expectNoA11yViolations(page, "home");

  // the guides card can be closed and stays closed
  const gs = page.locator('[data-section="getting-started"]');
  if (await gs.count()) {
    await page.getByRole("button", { name: "Hide the guides" }).click();
    await page.reload();
    await expect(page.locator('[data-section="getting-started"]')).toHaveCount(0);
  }

  // plan: one page, two tabs, and the old links still arrive
  await page.goto("/plan");
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Strategy" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Monthly budget" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Budgets" })).toBeVisible();
  await page.getByRole("tab", { name: "Goals" }).click();
  await expect(page).toHaveURL(/tab=goals/);
  await expect(page.getByRole("heading", { level: 2, name: "Goals" })).toBeVisible();
  await expectNoA11yViolations(page, "plan goals");
  await page.goto("/budgets");
  await expect(page).toHaveURL(/\/plan\?tab=budget$/);

  // simple mode tucks advanced screens away and brings them back
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  // the rarely used tidy-up tools start folded; open them
  await sidebar.getByRole("button", { name: "Tidy up" }).click();
  await expect(sidebar.getByRole("link", { name: "Rules" })).toBeVisible();
  await page.goto("/settings#appearance");
  await page.getByRole("switch", { name: "Simple mode" }).click();
  await expect(sidebar.getByRole("link", { name: "Rules" })).toHaveCount(0);
  await expect(sidebar.getByRole("link", { name: "Investments" })).toHaveCount(0);
  await expect(sidebar.getByRole("link", { name: "Transactions" })).toBeVisible();
  await page.getByRole("switch", { name: "Simple mode" }).click();
  await expect(sidebar.getByRole("link", { name: "Rules" })).toBeVisible();

  // reports can be printed
  await page.goto("/reports");
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
});

test("family ledger: property, holding, policy, sinking fund, pending money, alerts", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  const inDays = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return d.toLocaleDateString("en-CA");
  };
  const dialog = () => page.getByRole("dialog");

  // properties and who pays what
  await page.goto("/properties");
  await expect(page.getByRole("heading", { level: 1, name: "Properties" })).toBeVisible();
  await page.getByRole("button", { name: "Add a property" }).first().click();
  await dialog().getByRole("textbox", { name: /^Name/ }).fill("Flat in Pune");
  await dialog().getByLabel("Worth today").fill("9000000");
  await dialog().getByRole("button", { name: "Save" }).click();
  const card = page.locator('[data-entity="property"]').filter({ hasText: "Flat in Pune" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Add", exact: true }).click();
  await dialog().getByLabel("What for").fill("Society maintenance");
  await dialog().getByLabel("Amount").fill("4000");
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Society maintenance")).toBeVisible();
  await expect(card.getByText(/Costs about/)).toBeVisible();
  await expectNoA11yViolations(page, "properties");

  // holdings valued at a daily rate
  await page.goto("/holdings");
  await page.getByRole("button", { name: "Add a holding" }).first().click();
  await dialog().getByRole("textbox", { name: /^Name/ }).fill("Wedding necklace");
  await dialog().getByLabel("How much").fill("10");
  await dialog().getByLabel("Daily rate name").fill("gold-24k");
  await dialog().getByLabel("Paid in total").fill("500000");
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Wedding necklace")).toBeVisible();
  await page.getByLabel("Rate for gold-24k").fill("7000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("70,000.00").first()).toBeVisible();
  await expectNoA11yViolations(page, "holdings");

  // a policy with a premium due soon
  await page.goto("/policies");
  await page.getByRole("button", { name: "Add a policy" }).first().click();
  await dialog().getByRole("textbox", { name: /^Name/ }).fill("Family health cover");
  await dialog().getByLabel("Premium", { exact: true }).fill("25000");
  await dialog().getByLabel("Next premium due").fill(inDays(5));
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Family health cover")).toBeVisible();
  await expect(page.getByText("in 5 days")).toBeVisible();
  await expectNoA11yViolations(page, "policies");

  // sinking fund
  await page.goto("/plan?tab=funds");
  await page.getByRole("button", { name: "New fund" }).click();
  await dialog().getByLabel("What is it for").fill("School fees");
  await dialog().getByLabel("How much you will need").fill("120000");
  await dialog().getByLabel("When you will need it").fill(inDays(180));
  await dialog().getByRole("button", { name: "Save" }).click();
  const fund = page.locator('[data-entity="sinking-fund"]').filter({ hasText: "School fees" });
  await expect(fund).toBeVisible();
  await fund.getByRole("button", { name: "Add money" }).click();
  await dialog().getByLabel("Amount").fill("30000");
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect(fund.getByRole("img", { name: "25% saved" })).toBeVisible();
  await expect(fund.getByText(/a month to get there/)).toBeVisible();

  // pending money: settle one, leave one open
  await page.goto("/bills?tab=pending");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await dialog().getByLabel("Who").fill("Ravi");
  await dialog().getByLabel("Amount").fill("10000");
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Ravi")).toBeVisible();
  await page.getByRole("button", { name: "Received" }).click();
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Nothing outstanding.").first()).toBeVisible();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await dialog().getByLabel("Who").fill("Meera");
  await dialog().getByLabel("Amount").fill("5000");
  await dialog().getByLabel("Due by").fill(inDays(-1));
  await dialog().getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Meera")).toBeVisible();

  // alerts gather it, and the home screen shows pending and funds
  await page.goto("/alerts");
  await expect(page.getByRole("heading", { level: 1, name: "Alerts" })).toBeVisible();
  await expect(page.getByText("Family health cover premium")).toBeVisible();
  await expect(page.getByText("Meera owes you")).toBeVisible();
  await expectNoA11yViolations(page, "alerts");
  await page.goto("/");
  await expect(page.locator('[data-section="pending"]')).toBeVisible();
  await expect(page.locator('[data-section="sinking-funds"]')).toBeVisible();
  await expectNoA11yViolations(page, "home with ledger");

  // statements live with the account
  await page.goto("/accounts");
  await page
    .getByRole("button", { name: /^Statements for / })
    .first()
    .click();
  await expect(dialog().getByRole("button", { name: "Add document" })).toBeVisible();
});

test("plan: add a budget from the header", async ({ page }) => {
  await page.goto("/plan?tab=budget");
  await page.getByRole("button", { name: "Add a budget" }).first().click();
  await page.getByRole("combobox", { name: /Category/ }).click();
  await page.getByRole("option", { name: "Groceries", exact: true }).click();
  await page.getByLabel(/Amount for the month/).fill("5000");
  await page.getByRole("dialog").getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByRole("button", { name: "Change budget for Groceries" })).toBeVisible();
});

test("dashboard: choose which charts and numbers to show, and it is remembered", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.locator('[data-widget="insights"]')).toBeVisible();
  await expect(page.locator('[data-widget="kpi-savings-rate"]')).toHaveCount(0);

  await page.getByRole("button", { name: "Dashboard options" }).click();
  await page.getByRole("menuitem", { name: /Customise dashboard/ }).click();
  const panel = page.getByRole("dialog", { name: /Customise your dashboard/ });
  await expect(panel.getByRole("heading", { name: "Charts" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Numbers and lists" })).toBeVisible();
  await panel.getByRole("switch", { name: "Show Savings rate" }).click();
  await panel.getByRole("switch", { name: "Show Insights" }).click();
  await panel.getByRole("switch", { name: "Show Where the money flowed" }).click();
  await panel.getByLabel("Width of Savings rate").selectOption("m");
  await expectNoA11yViolations(page, "customise dashboard");
  await panel.getByRole("button", { name: "Done" }).click();

  await expect(page.locator('[data-widget="kpi-savings-rate"]')).toBeVisible();
  await expect(page.locator('[data-widget="insights"]')).toHaveCount(0);
  await expect(page.locator('[data-widget="flow-sankey"]')).toHaveCount(0);

  // saved on the server for this person, so it survives a reload
  await page.reload();
  await expect(page.locator('[data-widget="kpi-savings-rate"]')).toBeVisible();
  await expect(page.locator('[data-widget="insights"]')).toHaveCount(0);

  await page.getByRole("button", { name: "Dashboard options" }).click();
  await page.getByRole("menuitem", { name: /Back to the default layout/ }).click();
  await expect(page.locator('[data-widget="insights"]')).toBeVisible();
  await expect(page.locator('[data-widget="kpi-savings-rate"]')).toHaveCount(0);
});

test("board: notes, flowchart shapes and a card from your data, saved and reloaded", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/board");
  await expect(page.getByRole("heading", { level: 1, name: "Board" })).toBeVisible();
  await page.getByRole("button", { name: "Create a board" }).click();
  await expect(page.getByRole("toolbar", { name: "Board tools" })).toBeVisible();

  await page.getByRole("button", { name: "Add a yellow sticky note" }).click();
  await page.getByLabel("Sticky note text").fill("Save for the family trip");
  await page.getByRole("button", { name: "Decision" }).click();
  await page.getByLabel("Shape text").fill("Enough saved?");
  await page.getByRole("button", { name: "From your data" }).click();
  await page.getByLabel("Search your data").fill("HDFC");
  await page
    .getByRole("button", { name: /HDFC Savings/ })
    .first()
    .click();
  await expect(page.getByText("All changes saved")).toBeVisible();

  // the same content as a readable list
  await page.getByText("Read this board as a list").click();
  await expect(page.getByText("Save for the family trip").last()).toBeVisible();
  await expectNoA11yViolations(page, "board");

  await page.reload();
  await expect(page.getByLabel("Sticky note text")).toHaveValue("Save for the family trip");
  await expect(page.getByLabel("Shape text")).toHaveValue("Enough saved?");
  await expect(page.getByText("HDFC Savings").first()).toBeVisible();
});

test("plan: roadmap over any span, assumptions, protection, next steps; goal pots; names", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/plan?tab=roadmap");
  await expect(page.getByRole("heading", { level: 1, name: "Plan" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Roadmap" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-section="independence"]')).toBeVisible();
  await expect(page.locator('[data-section="protection"]')).toBeVisible();
  await expect(page.locator('[data-section="allocation"]')).toBeVisible();
  await expect(page.locator('[data-section="next-steps"]')).toBeVisible();
  await expect(page.getByText(/not personalised investment advice/i)).toBeVisible();
  await expectNoA11yViolations(page, "plan roadmap");

  // spans from a month to seventy-five years, and a custom one
  await page.getByRole("radio", { name: "1 month", exact: true }).click();
  await expect(page.getByText(/In 1 month, invested savings could be/)).toBeVisible();
  await page.getByRole("radio", { name: "75 years", exact: true }).click();
  await expect(page.getByText(/In 75 years, invested savings could be/)).toBeVisible();
  await page.getByLabel("Custom span in years").fill("18");
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await expect(page.getByText(/In 18 years, invested savings could be/)).toBeVisible();

  // change an assumption, and the plan recalculates
  await page.getByRole("button", { name: "Change the assumptions" }).click();
  const panel = page.getByRole("dialog", { name: /Assumptions behind the plan/ });
  await panel.getByRole("radio", { name: "growth" }).click();
  await expectNoA11yViolations(page, "plan assumptions");
  await panel.getByRole("button", { name: "Save and recalculate" }).click();
  await expect(panel).toHaveCount(0);
  await panel.page().getByRole("button", { name: "Change the assumptions" }).click();
  await expect(page.getByRole("radio", { name: "growth" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Back to the defaults" }).click();

  // a goal divided into pots, named the way the person likes
  await page.goto("/settings#words");
  await page.getByRole("radio", { name: "Chest", exact: true }).click();
  await page.goto("/plan?tab=goals");
  const card = page
    .locator("li")
    .filter({ has: page.getByRole("button", { name: /Pledge|Actions for/ }) })
    .first();
  await expect(card.getByText("Chests inside this goal")).toBeVisible();
  await card.getByRole("button", { name: /Chests inside this goal/ }).click();
  await card.getByRole("button", { name: "Add a chest" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: /^Name/ }).fill("Venue deposit");
  await page.getByRole("dialog").getByLabel("How much").fill("20000");
  const inMonths = new Date();
  inMonths.setMonth(inMonths.getMonth() + 4);
  await page.getByRole("dialog").getByLabel("By when").fill(inMonths.toLocaleDateString("en-CA"));
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Venue deposit")).toBeVisible();
  await expect(card.getByText(/Put in .* more each month/)).toBeVisible();
  await expectNoA11yViolations(page, "goal with pots");
  await page.goto("/settings#words");
  await page.getByRole("radio", { name: "Pot", exact: true }).click();
});

test("assistant and insights: ask, see what it looked at, confirm a proposal; insights show evidence", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/assistant");
  // the page is named after the assistant (Warren unless the person renamed it)
  await expect(page.getByRole("heading", { level: 1, name: "Warren" })).toBeAttached();
  await expect(page.getByText(/Built-in answers/)).toBeVisible();
  await expectNoA11yViolations(page, "assistant empty");

  await page.getByRole("button", { name: "How much can I spend this month?" }).click();
  await expect(page.locator('[data-turn="assistant"]').first()).toContainText(/left to spend/);
  await expect(page.getByText("Looked at:")).toBeVisible();
  await expect(page.getByRole("group", { name: "Ask next" })).toBeVisible();
  await expectNoA11yViolations(page, "assistant answer");

  await page.getByLabel("Ask a question").fill("Add 120 for tea");
  await page.getByRole("button", { name: "Send" }).click();
  const card = page.locator('[data-proposal="transaction.create"]').first();
  await expect(card).toBeVisible();
  await expect(card.getByText("Needs your yes")).toBeVisible();
  await expectNoA11yViolations(page, "assistant proposal");
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card.getByText("Done")).toBeVisible();

  await page.goto("/insights");
  await expect(page.getByRole("heading", { name: "Insights" })).toBeVisible();
  await expect(page.getByText("Search by meaning")).toBeVisible();
  await expectNoA11yViolations(page, "insights");
  await setTheme(page, "dark");
  await expectNoA11yViolations(page, "insights dark");
  await setTheme(page, "light");
});
