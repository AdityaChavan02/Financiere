import { describe, expect, it } from "vitest";
import { CATEGORY_CATALOGUE, iconFor, suggestFromText } from "./categoryCatalogue.js";

describe("category catalogue", () => {
  it("offers a few hundred categories, nested several levels deep", () => {
    expect(CATEGORY_CATALOGUE.length).toBeGreaterThan(250);
    expect(Math.max(...CATEGORY_CATALOGUE.map((n) => n.depth))).toBeGreaterThanOrEqual(2);
  });

  it("has unique keys and every parent exists before its child", () => {
    const seen = new Set<string>();
    for (const n of CATEGORY_CATALOGUE) {
      expect(seen.has(n.key), n.key).toBe(false);
      if (n.parentKey) expect(seen.has(n.parentKey), `${n.key} parent`).toBe(true);
      seen.add(n.key);
    }
  });

  it("keeps the older flat default names as top-level roots", () => {
    const roots = new Set(CATEGORY_CATALOGUE.filter((n) => n.depth === 0).map((n) => n.name));
    for (const old of [
      "Salary",
      "Business income",
      "Interest & dividends",
      "Other income",
      "Groceries",
      "Food & dining",
      "Rent & housing",
      "Utilities & bills",
      "Transport & fuel",
      "Health",
      "Education",
      "Shopping",
      "Entertainment",
      "Travel",
      "Insurance",
      "Loan EMI",
      "Taxes",
      "Investments",
      "Gifts & donations",
      "Personal care",
      "Subscriptions",
      "Fees & charges",
      "Cash withdrawal",
      "Transfer",
    ])
      expect(roots.has(old), old).toBe(true);
  });

  it("gives every category an icon from what it means, never left blank", () => {
    for (const n of CATEGORY_CATALOGUE) expect(n.icon.length, n.name).toBeGreaterThan(0);
    expect(iconFor("Petrol")).toBe("fuel");
    expect(iconFor("Electricity")).toBe("zap");
    expect(iconFor("Dental")).toBe("smile");
    expect(iconFor("Something unheard of")).toBe("tag");
    expect(iconFor("Something unheard of", "income")).toBe("badge-indian-rupee");
  });

  it("suggests the most specific category for a narration", () => {
    expect(suggestFromText("Swiggy order")[0]?.name).toBe("Food delivery");
    expect(suggestFromText("HP PETROL PUMP")[0]?.name).toBe("Petrol");
    expect(suggestFromText("Netflix subscription")[0]?.name).toBe("Video streaming");
    expect(suggestFromText("zzzz qqqq")).toEqual([]);
  });
});
