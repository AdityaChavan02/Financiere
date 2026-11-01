import { describe, expect, it } from "vitest";
import { withEarlierRequest } from "../src/agent/local-intent.js";
import { monthSaid, runWrite, type Lookups } from "../src/agent/runners.js";

const lookups: Lookups = {
  today: "2026-11-01",
  currency: "INR",
  categories: async () => [
    { id: "food", name: "Food & dining", kind: "expense", parentId: null },
    { id: "dine", name: "Dining out", kind: "expense", parentId: "food" },
    { id: "groc", name: "Groceries", kind: "expense", parentId: null },
  ],
  accounts: async () => [],
  bills: async () => [],
  recentTransactions: async () => [],
};

describe("a budget said in words", () => {
  it("reads 'food and dining' as Food & dining, and a month by its name", async () => {
    const out = await runWrite("set_budget", "I want you to set up a new budget of 20,000 for food and dining for the month of December.", lookups);
    expect(out && "call" in out && out.call.args).toMatchObject({ categoryId: "food", month: "2026-12", amountMinor: "2000000" });
  });

  it("asks for the category in a few words, and a short answer completes the request", async () => {
    const first = await runWrite("set_budget", "set a budget of 20000 for next month", lookups);
    expect(first && "ask" in first && first.ask).toMatch(/^Which category is the budget for/);
    const messages = [
      { role: "user" as const, content: "set a budget of 20000 for next month" },
      { role: "assistant" as const, content: "Which category is the budget for? For example: Food & dining, Groceries." },
      { role: "user" as const, content: "The budget is for food and dining." },
    ];
    const joined = withEarlierRequest(messages, 2, messages[2]?.content ?? "");
    expect(joined).toBe("set a budget of 20000 for next month The budget is for food and dining.");
    const done = await runWrite("set_budget", joined, lookups);
    expect(done && "call" in done && done.call.args).toMatchObject({ categoryId: "food", month: "2026-12", amountMinor: "2000000" });
  });

  it("leaves a request of its own, or an answer to no question, alone", () => {
    const own = [
      { role: "user" as const, content: "set a budget of 20000 for next month" },
      { role: "assistant" as const, content: "Which category is the budget for?" },
      { role: "user" as const, content: "what is my net worth" },
    ];
    expect(withEarlierRequest(own, 2, "what is my net worth")).toBe("what is my net worth");
    const none = [
      { role: "user" as const, content: "how much did I spend" },
      { role: "assistant" as const, content: "This month you spent ₹500." },
      { role: "user" as const, content: "food and dining" },
    ];
    expect(withEarlierRequest(none, 2, "food and dining")).toBe("food and dining");
  });

  it("names months: next, a name this year, a name already gone, an explicit year", () => {
    expect(monthSaid("for next month", "2026-11-01")).toBe("2026-12");
    expect(monthSaid("in December", "2026-11-01")).toBe("2026-12");
    expect(monthSaid("for March", "2026-11-01")).toBe("2027-03");
    expect(monthSaid("for March 2026", "2026-11-01")).toBe("2026-03");
    expect(monthSaid("a budget of 500", "2026-11-01")).toBe("2026-11");
  });
});
