import { describe, expect, it } from "vitest";
import { isNamedCategoryLabel } from "./category-label";

describe("category-picker labels", () => {
  it("keeps real category names and hides parser/markup placeholders", () => {
    expect(isNamedCategoryLabel("Groceries")).toBe(true);
    expect(isNamedCategoryLabel("भोजन")).toBe(true);
    expect(isNamedCategoryLabel("**")).toBe(false);
    expect(isNamedCategoryLabel(" * ")).toBe(false);
    expect(isNamedCategoryLabel(" ")).toBe(false);
  });
});
