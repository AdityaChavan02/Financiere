import { expect, type Page, test } from "@playwright/test";

/**
 * Design rules that are measured, not argued (see audit_reports/DESIGN-AUDIT.md and CLAUDE.md):
 *  - nothing scrolls sideways at phone width
 *  - no visible text under 12 px
 *  - headings never skip a level
 *  - every field has a label
 *  - nothing a person taps or clicks is smaller than 24 px (inline links inside a sentence, and fields inside a
 *    label, are exempt as in WCAG 2.2 target size)
 * They run on every screen, in light and dark, so a new screen cannot bring a defect back.
 */
const ROUTES = [
  "",
  "transactions",
  "accounts",
  "bills",
  "scan",
  "plan",
  "investments",
  "reports",
  "people",
  "properties",
  "holdings",
  "policies",
  "documents",
  "business",
  "insights",
  "alerts",
  "assistant",
  "board",
  "import",
  "categories",
  "rules",
  "organise",
  "settings",
];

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
});

async function findings(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const name = (el: Element) =>
      `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className ? `.${el.className.split(/\s+/)[0]}` : ""} "${(el.textContent ?? "").trim().slice(0, 24)}"`;
    if (document.documentElement.scrollWidth > window.innerWidth + 1)
      out.push(
        `scrolls sideways: ${document.documentElement.scrollWidth}px wide in a ${window.innerWidth}px window`,
      );

    let last = 0;
    for (const h of document.querySelectorAll("main h1, main h2, main h3, main h4")) {
      const level = Number(h.tagName[1]);
      if (last && level - last > 1) out.push(`heading jumps from h${last} to h${level}: ${name(h)}`);
      last = level;
    }

    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;

      const hasText = [...el.childNodes].some(
        (n) => n.nodeType === 3 && (n.textContent ?? "").trim().length > 0,
      );
      if (hasText && Number.parseFloat(cs.fontSize) < 12)
        out.push(`text under 12px (${cs.fontSize}): ${name(el)}`);

      if (
        el.matches("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea") &&
        !el.getAttribute("aria-label") &&
        !el.getAttribute("aria-labelledby") &&
        !(el.id && document.querySelector(`label[for="${el.id}"]`)) &&
        !el.closest("label") &&
        !el.closest("[aria-hidden=true]")
      )
        out.push(`field without a label: ${name(el)}`);

      const interactive = el.matches(
        "a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=radio]",
      );
      // not a target a person uses: screen-reader-only, the hidden mirror of a custom select, or the zoomable Board canvas
      const clipped = el.closest(".sr-only, [aria-hidden=true], .react-flow");
      // a link or button inside a sentence is exempt (WCAG 2.2 target size, "inline")
      const sentence = el.closest("p");
      const inline =
        cs.display === "inline" ||
        (!!sentence &&
          (sentence.textContent ?? "").trim().length > (el.textContent ?? "").trim().length + 12);
      const inLabel = el.matches("input") && el.closest("label");
      if (interactive && !clipped && !inline && !inLabel && (box.width < 24 || box.height < 24))
        out.push(`target under 24px (${Math.round(box.width)}x${Math.round(box.height)}): ${name(el)}`);
    }
    return [...new Set(out)];
  });
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test(`every screen keeps the design rules on a phone (${scheme})`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width: 390, height: 844 });
      const bad: string[] = [];
      for (const route of ROUTES) {
        await page.goto(`/${route}`);
        await page.locator("main h1, main h2").first().waitFor();
        await page.waitForLoadState("networkidle");
        for (const f of await findings(page)) bad.push(`/${route} (phone): ${f}`);
      }
      expect(bad, bad.join("\n")).toEqual([]);
    });

    test(`every screen keeps the design rules on a desktop (${scheme})`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      const bad: string[] = [];
      for (const route of ROUTES) {
        await page.goto(`/${route}`);
        await page.locator("main h1, main h2").first().waitFor();
        await page.waitForLoadState("networkidle");
        for (const f of await findings(page)) bad.push(`/${route} (desktop): ${f}`);
      }
      expect(bad, bad.join("\n")).toEqual([]);
    });
  });
}
