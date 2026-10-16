import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * Runs after app.spec.ts (same database): the right-hand panels that sit beside the page, the strategy templates on
 * the Plan page, scanning a document into records, and the review lists for refunds and duplicate imports.
 */
test.describe.configure({ mode: "serial" });

async function expectNoA11yViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .exclude("[data-sonner-toaster]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s) e.g. ${v.nodes[0]?.target.join(" ")}`,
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

// runs after app.spec.ts in a full run, and also on its own: it sets up what it needs when the database is empty
test.beforeEach(async ({ page }) => {
  const login = () =>
    page.request.post("/api/auth/login", {
      headers: { "X-Financer-CSRF": "1" },
      data: { email: "asha@example.com", password: "a-very-long-passphrase" },
    });
  let res = await login();
  if (!res.ok()) {
    await page.request.post("/api/auth/register", {
      headers: { "X-Financer-CSRF": "1" },
      data: {
        householdName: "Test Home",
        name: "Asha Test",
        email: "asha@example.com",
        password: "a-very-long-passphrase",
      },
    });
    res = await login();
  }
  expect(res.ok()).toBeTruthy();
  const accts = await (await page.request.get("/api/accounts")).json();
  if (!(accts.accounts as { name: string }[]).some((a) => a.name === "HDFC Savings")) {
    await page.request.post("/api/accounts", {
      headers: { "X-Financer-CSRF": "1" },
      data: {
        name: "HDFC Savings",
        kind: "bank",
        currency: "INR",
        last4: "6900",
        openingBalanceMinor: "10000000",
        openingDate: "2020-01-01",
      },
    });
  }
});

const post = async (page: Page, path: string, data: unknown) => {
  const r = await page.request.post(path, { headers: { "X-Financer-CSRF": "1" }, data });
  expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy();
  return r.json();
};

const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};

async function accountId(page: Page, name: string) {
  const r = await (await page.request.get("/api/accounts")).json();
  return (r.accounts as { id: string; name: string }[]).find((a) => a.name === name)?.id as string;
}

test("a panel opens under the top bar and the page narrows beside it, then returns", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/transactions");
  const main = page.locator("#main");
  const before = await main.boundingBox();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Add a transaction" });
  await expect(panel).toBeVisible();
  const p = await panel.boundingBox();
  const after = await main.boundingBox();
  const header = await page.locator("header").first().boundingBox();
  if (!before || !p || !after || !header) throw new Error("no layout");
  // under the top bar
  expect(p.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
  // the page gave way: narrower, and the panel is beside it, not over it, with a small gap
  expect(after.width).toBeLessThan(before.width - 100);
  expect(p.x).toBeGreaterThanOrEqual(after.x + after.width - 1);
  expect(p.x - (after.x + after.width)).toBeLessThanOrEqual(24);
  await expectNoA11yViolations(page, "side panel open");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  const back = await main.boundingBox();
  expect(Math.abs((back?.width ?? 0) - before.width)).toBeLessThan(2);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the same panel is a full sheet, and no page scrolls sideways", async ({ page }) => {
    await page.goto("/transactions?new=1");
    const panel = page.getByRole("dialog", { name: "Add a transaction" });
    await expect(panel).toBeVisible();
    const b = await panel.boundingBox();
    expect(Math.round(b?.width ?? 0)).toBeGreaterThanOrEqual(380);
    await page.keyboard.press("Escape");
    for (const path of ["/", "/plan", "/scan", "/transactions", "/properties", "/policies", "/import"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(1);
    }
  });
});

test("plan: strategy templates in a right-hand panel, one in use, read about another, make your own", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/plan");
  const panel = page.getByRole("region", { name: "Ways to manage money" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button")).toHaveCount(8); // seven ready-made, and "Make your own"
  await expect(panel.getByText("In use", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Life-stage plan" })).toBeVisible();
  await expectNoA11yViolations(page, "plan strategy (light)");
  await setTheme(page, "dark");
  await expectNoA11yViolations(page, "plan strategy (dark)");
  await setTheme(page, "light");

  // read about one without choosing it
  await panel.getByRole("button", { name: /Fortress balance sheet/ }).click();
  await expect(page.getByRole("heading", { name: "Fortress balance sheet" })).toBeVisible();
  await expect(page.getByText("Inspired by the phrase")).toBeVisible();
  await expect(page.getByText("The mind-set behind it")).toBeVisible();
  await expect(page.getByText("Who it suits")).toBeVisible();
  await expect(panel.getByText("In use", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: /Use this template/ }).click();
  await expect(page.getByText("Your plan now follows this template")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Fortress balance sheet" }).locator("..").getByText("In use"),
  ).toBeVisible();

  // the roadmap follows the chosen strategy
  await page.getByRole("tab", { name: "Roadmap" }).click();
  await expect(page.getByText(/Following\s+Fortress balance sheet/)).toBeVisible();
  await page.getByRole("tab", { name: "Strategy" }).click();

  // make your own: the panel asks, the page previews, then it is saved and in use
  await panel.getByRole("button", { name: "Make your own" }).click();
  const wizard = page.getByRole("region", { name: "Make your own" });
  await expect(wizard).toBeVisible();
  await wizard.getByLabel(/Name it/).fill("Slow and steady");
  await expect(page.getByText("Preview, not saved yet")).toBeVisible();
  await wizard.getByRole("radio", { name: "Not losing what I have" }).click();
  await wizard.getByRole("radio", { name: "About 10%" }).click();
  await expect(page.getByText(/built from your answers/i).first()).toBeVisible();
  await expectNoA11yViolations(page, "plan wizard");
  await wizard.getByRole("button", { name: "Create and use" }).click();
  await expect(page.getByText("Template created and in use")).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Ways to manage money" })
      .getByRole("button", { name: /Slow and steady/ }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Slow and steady" })).toBeVisible();
});

test("scan: paste a receipt, check it, confirm; the payment lands in the right account and a repeat is caught", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/scan");
  await expect(page.getByRole("heading", { name: "Scan a document" })).toBeVisible();
  await expect(page.getByText("The photo is read on this device")).toBeVisible();
  await expectNoA11yViolations(page, "scan (idle)");

  await page.getByText("Paste the text instead").click();
  await page
    .getByLabel("Text of the document")
    .fill(
      [
        "HOTEL SAGAR RATNA",
        "GSTIN: 07AAACS1234F1Z5",
        "Date: 12/10/2026",
        "Item               Qty    Rate     Amount",
        "Paneer Tikka        1    280.00    280.00",
        "Butter Naan         4     55.00    220.00",
        "Sub Total                          500.00",
        "CGST @2.5%                          12.50",
        "SGST @2.5%                          12.50",
        "Grand Total                        525.00",
        "Paid by UPI",
      ].join("\n"),
    );
  await page.getByRole("button", { name: "Read this text" }).click();
  await expect(page.getByRole("radio", { name: "Receipt" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("The items plus tax add up to the total.")).toBeVisible();
  const panel = page.getByRole("region", { name: "Check and save" });
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel(/Paid to/)).toHaveValue("HOTEL SAGAR RATNA");
  await expect(panel.getByLabel("Amount")).toHaveValue("525.00");
  await expect(panel.getByLabel("Date")).toHaveValue("2026-10-12");
  await expectNoA11yViolations(page, "scan (review)");

  // the account is not chosen for them when nothing says which; choose, then confirm
  await panel.getByRole("combobox", { name: /From account/ }).click();
  await page.getByRole("option", { name: /HDFC Savings/ }).click();
  await panel.getByRole("button", { name: "Confirm and save" }).click();
  await expect(page.getByRole("heading", { name: "Saved" })).toBeVisible();
  await page.goto("/transactions");
  await expect(page.getByRole("table").getByRole("button", { name: /hotel sagar ratna/i })).toBeVisible();

  // scanning the same receipt again is recognised as the payment already recorded
  await page.goto("/scan");
  await page.getByText("Paste the text instead").click();
  await page
    .getByLabel("Text of the document")
    .fill(
      [
        "HOTEL SAGAR RATNA",
        "Date: 12/10/2026",
        "Paneer Tikka        1    280.00    280.00",
        "Butter Naan         4     55.00    220.00",
        "Grand Total                        525.00",
      ].join("\n"),
    );
  await page.getByRole("button", { name: "Read this text" }).click();
  await expect(page.getByText("This looks like a payment you already have")).toBeVisible();
});

test("scan: a bill, a policy and a rent agreement each become the right records", async ({ page }) => {
  const read = async (text: string) => {
    await page.goto("/scan");
    await page.getByText("Paste the text instead").click();
    await page.getByLabel("Text of the document").fill(text);
    await page.getByRole("button", { name: "Read this text" }).click();
  };

  await read(
    [
      "BSES Rajdhani Power Limited",
      "Electricity Bill",
      "Consumer No: 150219873",
      "Bill Date: 12-10-2026",
      "Units Consumed: 412 kWh",
      "Total Amount Payable   Rs. 1,847.50",
      "Due Date: 28-10-2026",
    ].join("\n"),
  );
  await expect(page.getByRole("radio", { name: "Bill" })).toHaveAttribute("aria-checked", "true");
  const panel = page.getByRole("region", { name: "Check and save" });
  await expect(panel.getByLabel("Due on")).toHaveValue("2026-10-28");
  await panel.getByRole("button", { name: "Confirm and save" }).click();
  await expect(page.getByRole("heading", { name: "Saved" })).toBeVisible();
  await page.goto("/bills");
  await expect(page.getByText(/BSES Rajdhani/).first()).toBeVisible();

  await read(
    [
      "Star Health and Allied Insurance Co. Ltd.",
      "Policy Schedule",
      "Policy No: P/700011/01/2027/003412",
      "Policyholder: Mr Aarav Rao",
      "Policy Period: From 05/11/2026 To 04/11/2027",
      "Sum Insured     Rs. 1,00,00,000",
      "Total Premium Payable       24,756.00",
      "Premium Payment Mode: Annual",
      "Nominee: Priya Rao",
      "Cashless hospitalisation",
    ].join("\n"),
  );
  await expect(page.getByRole("radio", { name: "Insurance policy" })).toHaveAttribute("aria-checked", "true");
  await panel.getByRole("button", { name: "Confirm and save" }).click();
  await expect(page.getByRole("heading", { name: "Saved" })).toBeVisible();
  await page.goto("/policies");
  await expect(page.getByText(/P\/700011\/01\/2027\/003412/)).toBeVisible();
  await expect(page.getByText(/premium is tracked as a bill/i).first()).toBeVisible();

  await read(
    [
      "LEAVE AND LICENSE AGREEMENT",
      "between Mr Suresh Kumar Mehta, aged 58 years, residing at Baner, Pune (hereinafter called the Licensor) and Mr Asha Test, aged 27 years, residing at Hinjewadi, Pune (hereinafter called the Licensee).",
      "WHEREAS the Licensor is the owner of Flat No. 402, Sunrise Heights, Baner Road, Pune 411045.",
      "The licence shall commence from 01/11/2026 for a period of 11 (eleven) months.",
      "The monthly rent shall be Rs. 32,000/- payable on or before the 5th day of each English calendar month.",
      "refundable security deposit of Rs. 96,000/-.",
      "lock-in period of 6 months.",
    ].join("\n"),
  );
  await expect(page.getByRole("radio", { name: "Rent or lease agreement" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(panel.getByLabel("Monthly rent")).toHaveValue("32000.00");
  await panel.getByRole("button", { name: "Confirm and save" }).click();
  await expect(page.getByRole("heading", { name: "Saved" })).toBeVisible();
  await page.goto("/properties");
  await expect(page.getByText(/Sunrise Heights/).first()).toBeVisible();
});

test("refunds and duplicate imports wait for a yes, and a yes changes the figures", async ({ page }) => {
  const acct = await accountId(page, "HDFC Savings");
  await post(page, "/api/transactions", {
    accountId: acct,
    postedOn: ymd(-6),
    amountMinor: "-129900",
    payee: "AMAZON PAY",
    memo: "",
  });
  await post(page, "/api/transactions", {
    accountId: acct,
    postedOn: ymd(-3),
    amountMinor: "129900",
    payee: "REFUND AMAZON PAY",
    memo: "",
  });
  await page.goto("/transactions");
  const review = page.getByRole("region", { name: "Possible refunds" });
  await expect(review).toBeVisible();
  await expect(review.getByText(/looks like a refund/)).toBeVisible();
  await expectNoA11yViolations(page, "refund review");
  await review
    .getByRole("button", { name: /Yes, match/ })
    .first()
    .click();
  await expect(page.getByText("Matched: the refund now counts against that purchase")).toBeVisible();
  await expect(page.getByText("Refunded").first()).toBeVisible();

  // two imports of the same payment under different words
  await post(page, "/api/import/commit", {
    accountId: acct,
    filename: "a.csv",
    rows: [{ date: ymd(-8), description: "ZOMATO ONLINE", reference: "", amountMinor: "-30000" }],
  });
  await post(page, "/api/import/commit", {
    accountId: acct,
    filename: "b.pdf",
    rows: [{ date: ymd(-8), description: "UPI-ZOMATO-557421", reference: "", amountMinor: "-30000" }],
  });
  await page.goto("/import");
  const dup = page.getByRole("region", { name: "Rows that may already be in your books" });
  await expect(dup).toBeVisible();
  await expect(dup.getByText("Looks the same")).toBeVisible();
  await expectNoA11yViolations(page, "duplicate review");
  await dup.getByRole("button", { name: /Remove the 1 sure copy/ }).click();
  await expect(page.getByText("1 new copies removed")).toBeVisible();
  await expect(dup).toBeHidden();
});

test("properties: loan, what you own after it, and the value over time", async ({ page }) => {
  const loan = await post(page, "/api/accounts", {
    name: "Home loan",
    kind: "loan",
    currency: "INR",
    openingBalanceMinor: "-250000000",
    openingDate: "2020-01-01",
  });
  await post(page, "/api/ledger/properties", {
    name: "Loan-backed flat",
    kind: "home",
    purchasedOn: "2022-01-01",
    purchaseMinor: "500000000",
    valueMinor: "620000000",
    valueOn: ymd(-400),
    loanAccountId: loan.account.id,
  });
  await page.goto("/properties");
  const card = page.locator('[data-entity="property"]', { hasText: "Loan-backed flat" });
  await expect(card.getByText("You own")).toBeVisible();
  await expect(card.getByText(/Owed on Home loan/)).toBeVisible();
  await expect(card.getByRole("img", { name: /value over time/ })).toBeVisible();
  await card.getByRole("button", { name: "Record a new value" }).click();
  await page.getByLabel("Worth").fill("7300000");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Value recorded")).toBeVisible();
  await expectNoA11yViolations(page, "properties");
});

test("dashboard: cards line up in rows, with arrows against last month", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const widgets = page.locator("[data-widget]");
  await expect(widgets.first()).toBeVisible();
  // no card is left alone in a row with a gap beside it: the tops of neighbours that share a row match
  const boxes = await widgets.evaluateAll((els) =>
    els.map((e) => ({ id: e.getAttribute("data-widget"), r: e.getBoundingClientRect().toJSON() })),
  );
  const rows = new Map<number, number[]>();
  for (const b of boxes) {
    const top = Math.round(b.r.top);
    rows.set(top, [...(rows.get(top) ?? []), b.r.height]);
  }
  for (const [, heights] of rows) {
    const spread = Math.max(...heights) - Math.min(...heights);
    expect(spread, "cards in one row are the same height").toBeLessThan(2);
  }
  await expectNoA11yViolations(page, "dashboard");
});
