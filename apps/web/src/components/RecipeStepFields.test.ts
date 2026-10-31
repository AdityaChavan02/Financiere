import { describe, expect, it } from "vitest";
import { fieldLabel, missingRequired } from "./RecipeStepFields";

describe("recipe step form", () => {
  it("turns a field key into words a person can read", () => {
    expect(fieldLabel("amountMinor")).toBe("Amount");
    expect(fieldLabel("categoryId")).toBe("Category id");
    expect(fieldLabel("month")).toBe("Month");
  });
  it("lists the required details a step still lacks, so a half-filled recipe is not saved", () => {
    const schema = {
      properties: { month: {}, amountMinor: {}, note: {} },
      required: ["month", "amountMinor"],
    };
    expect(missingRequired(schema, { month: "2026-11" })).toEqual(["amountMinor"]);
    expect(missingRequired(schema, { month: "2026-11", amountMinor: "250000" })).toEqual([]);
    expect(missingRequired(undefined, {})).toEqual([]);
  });
});
