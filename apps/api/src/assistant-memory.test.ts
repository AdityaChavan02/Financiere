import { describe, expect, it } from "vitest";
import { rankAssistantMemories } from "./assistant-memory.js";

describe("scoped assistant memory ranking", () => {
  const memories = [
    {
      id: "1",
      kind: "preference" as const,
      content: "Keep my emergency fund intact before suggesting purchases.",
    },
    { id: "2", kind: "correction" as const, content: "UPI payments to Green Basket are groceries." },
    { id: "3", kind: "context" as const, content: "I prefer short explanations about insurance." },
  ];

  it("selects only relevant user-provided context, with a small stable result cap", () => {
    expect(
      rankAssistantMemories("Can I buy this without reducing my emergency fund?", memories).map(
        (row) => row.id,
      ),
    ).toEqual(["1"]);
    expect(
      rankAssistantMemories("How did I categorize Green Basket UPI?", memories).map((row) => row.id),
    ).toEqual(["2"]);
    expect(rankAssistantMemories("What is the weather?", memories)).toEqual([]);
  });

  it("does not return more than six items", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      kind: "context" as const,
      content: `remember emergency fund account ${i}`,
    }));
    expect(rankAssistantMemories("emergency fund", many)).toHaveLength(6);
  });
});
