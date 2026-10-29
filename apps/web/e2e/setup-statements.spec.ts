import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * The guided setup with many statements: per-file checks, grouping into accounts, the wider real preview, the bottom
 * line on laptop screens, and a real import. All values are invented. Run on its own against a fresh database:
 *   pnpm --filter @financer/web exec playwright test setup-statements
 */
test.describe.configure({ mode: "serial" });

const hdfcHeader = (ending: string) => [
  "Detailed Statement,,,,",
  ",,,,Account Branch : MG Road Branch",
  "MR      ASHA RAO,,,,Address : 12 TEST STREET,",
  ",,,,City : BENGALURU",
  ",,,,Phone no. : 08012345678",
  ",,,,Cust ID : 123456789",
  `,,,,Account No : 12345678${ending} SAVINGS`,
  ",,,,RTGS/NEFT IFSC : HDFC0001234 MICR :560012345",
];
const table = (rows: string[]) => ["Date,Narration,Withdrawal,Deposit,Balance", ...rows];
const csv = (lines: string[]) => ({ mimeType: "text/csv", buffer: Buffer.from(lines.join("\n")) });

const april = csv([
  ...hdfcHeader("9012"),
  ...table(["01/04/26,UPI-ZOMATO-1,450.00,,9550.00", "02/04/26,SALARY APRIL,,50000.00,59550.00"]),
]);
const may = csv([
  ...hdfcHeader("9012"),
  ...table(["05/05/26,UPI-AMAZON-PAY,1299.00,,58251.00", "06/05/26,ELECTRICITY BILL,2100.00,,56151.00"]),
]);
const broken = csv([
  ...hdfcHeader("9012"),
  ...table(["10/05/26,UPI-SWIGGY-1,100.00,,56051.00", "11/05/26,UPI-SWIGGY-2,100.00,,99999.00"]),
]);
const icici = csv([
  "ICICI Bank Limited,,,,",
  "Account Type : Savings,,,,",
  ",,,,Account No : 00000004455",
  ",,,,IFSC : ICIC0000001",
  ...table(["03/04/26,GROCERY STORE,800.00,,4200.00", "04/04/26,REFUND,,300.00,4500.00"]),
]);
const junk = { mimeType: "text/csv", buffer: Buffer.from("hello\nthis is not a statement\n") };

// every test gets a fresh browser context, so sign in through the API after the first one
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("a household registers")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.stmt@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("a household registers and walks to the statements step", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Stmt Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.stmt@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page.getByRole("heading", { name: /make your money easier to understand/ })).toBeVisible();
  // the welcome animation can be skipped
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Welcome to Financiere" })).toHaveCount(0);
  // a public-domain saying, with its author and a link to the text it came from
  const quote = page.getByTestId("setup-quote");
  await expect(quote).toContainText("“");
  await expect(quote.getByRole("link")).toHaveAttribute("href", /gutenberg\.org\/ebooks\/\d+/);
  await page.getByRole("button", { name: "Next" }).click();
  // bank step: choose one bank and a type, then on
  await page.getByLabel("Select HDFC Bank").check();
  await page.getByRole("group", { name: /Account types at HDFC Bank/ }).getByLabel("Savings").check();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: /Add your statements/ })).toBeVisible();
});

test("many files are read together: grouped into accounts, each checked, bad files named", async ({ page }) => {
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  // the saved step is remembered, so walk to step 3 again if needed
  for (let i = 0; i < 3; i++) {
    if (await page.getByRole("heading", { name: /Add your statements/ }).isVisible()) break;
    await page.getByRole("button", { name: "Skip this step" }).click();
  }
  await page.getByTestId("statement-input").setInputFiles([
    { name: "hdfc-apr.csv", ...april },
    { name: "hdfc-may.csv", ...may },
    { name: "hdfc-broken.csv", ...broken },
    { name: "icici-apr.csv", ...icici },
    { name: "notes.csv", ...junk },
    { name: "hdfc-apr-again.csv", ...april },
  ]);
  const cards = page.getByTestId("account-card");
  await expect(cards).toHaveCount(2);

  const hdfc = cards.filter({ hasText: "HDFC Bank" });
  await expect(hdfc).toContainText("ending 9012");
  await expect(hdfc.getByTestId("statement-row")).toHaveCount(3);
  await expect(hdfc).toContainText("Starts at ₹10,000.00");
  await expect(hdfc).toContainText("01/04/2026 to 06/05/2026");
  // April to May leaves a gap, and the account says so
  await expect(hdfc).toContainText(/gap|missing|no statement/i);
  // the file whose balances do not add up is named and left out
  await expect(hdfc.getByTestId("statement-row").filter({ hasText: "hdfc-broken.csv" })).toContainText("Does not add up");
  await expect(hdfc.getByTestId("statement-row").filter({ hasText: "hdfc-apr.csv" })).toContainText("Adds up");

  const other = cards.filter({ hasText: "ICICI Bank" });
  await expect(other).toContainText("ending 4455");
  await expect(other).toContainText("Starts at ₹5,000.00");

  // files that cannot be used are listed with the reason, never silently dropped
  const bad = page.getByRole("list", { name: "Files that could not be used" });
  await expect(bad).toContainText("notes.csv");
  await expect(bad).toContainText("hdfc-apr-again.csv");
  await expect(bad).toContainText("Already added");

  // the preview shows the real accounts and transactions, with Indian dates
  const preview = page.getByTestId("preview-accounts");
  await expect(preview).toContainText("transactions");
  await expect(preview).toContainText("01/04/2026");
  await expect(preview).toContainText("UPI-ZOMATO-1");

  // the whole step, with its cards, chips and lists, passes the accessibility scan in light and dark
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => {
      localStorage.setItem("financer.theme", t);
      document.documentElement.classList.toggle("dark", t === "dark");
      document.documentElement.style.colorScheme = t;
    }, theme);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(
      results.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")} ${v.nodes[0]?.any[0]?.message ?? ""}`),
      `accessibility on the statements step (${theme})`,
    ).toEqual([]);
  }
});

test("the preview is wide and the bottom line is visible on laptop screens", async ({ page }) => {
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 3000 }).catch(() => undefined);
  for (const [w, h] of [
    [1366, 768],
    [1280, 720],
    [1536, 864],
    [1093, 614], // 1366x768 at 125% zoom
    [911, 512], // 1366x768 at 150% zoom: the layout stacks and the page scrolls
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    const aside = page.getByLabel("A preview of your setup");
    await expect(aside).toBeVisible();
    const box = await aside.boundingBox();
    const wide = w >= 1024;
    if (wide) expect(box?.width ?? 0, `preview width at ${w}x${h}`).toBeGreaterThanOrEqual(520);
    if (w >= 1280) expect((box?.width ?? 0) / w, `preview share at ${w}x${h}`).toBeGreaterThan(0.38);
    const foot = page.getByText(/You can pause, leave, or return to Setup later/);
    // stacked layouts scroll as a page; the bottom line must be reachable
    if (!wide) await foot.scrollIntoViewIfNeeded();
    const f = await foot.boundingBox();
    expect(f, `bottom line exists at ${w}x${h}`).not.toBeNull();
    expect((f?.y ?? 0) + (f?.height ?? 0), `bottom line inside the screen at ${w}x${h}`).toBeLessThanOrEqual(h + 1);
  }
});

test("finishing imports every checked statement into its account, once", async ({ page }) => {
  await page.goto("/welcome");
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 3000 }).catch(() => undefined);
  // add the statements again (the page keeps them in memory only), then go to the end
  for (let i = 0; i < 3; i++) {
    if (await page.getByRole("heading", { name: /Add your statements/ }).isVisible()) break;
    await page.getByRole("button", { name: "Skip this step" }).click();
  }
  await page.getByTestId("statement-input").setInputFiles([
    { name: "hdfc-apr.csv", ...april },
    { name: "hdfc-may.csv", ...may },
    { name: "hdfc-broken.csv", ...broken },
    { name: "icici-apr.csv", ...icici },
  ]);
  await expect(page.getByTestId("account-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Next" }).click(); // about you
  await expect(page.getByRole("heading", { name: "What matters to you?" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click(); // ready
  await page.getByRole("button", { name: /Import & open dashboard/ }).click();
  await expect(page).not.toHaveURL(/\/welcome/);

  const accounts = await (await page.request.get("/api/accounts")).json();
  const names = accounts.accounts.map((a: { name: string }) => a.name).sort();
  expect(names).toHaveLength(2);
  const hdfc = accounts.accounts.find((a: { institution: string }) => a.institution === "HDFC Bank");
  const tx = await (await page.request.get(`/api/transactions?accountId=${hdfc.id}&limit=50`)).json();
  // April (2) + May (2): the broken statement was left out
  expect(tx.transactions ?? tx.items ?? []).toHaveLength(4);
  const det = await (await page.request.get(`/api/accounts/${hdfc.id}/statement-details`)).json();
  const acct = det.details.find((d: { field: string }) => d.field === "accountNumber");
  expect(acct.value).toMatch(/^\*+9012$/);
  const batches = await (await page.request.get("/api/import/batches")).json();
  expect(batches.batches.length).toBe(3);

  // the details the bank printed are shown on the account: masked first, in full only when asked
  await page.goto("/accounts");
  // the HDFC card is the first one
  await page.getByRole("button", { name: "Statements" }).first().click();
  const details = page.getByTestId("account-details");
  await expect(details).toContainText("Customer ID");
  await expect(details).toContainText("123456789".slice(0, 0) + "*");
  await expect(details).not.toContainText("123456789012");
  await details.getByRole("button", { name: "Show all" }).click();
  await expect(details).toContainText("123456789012");
  await expect(details).toContainText("MG Road Branch");
});
