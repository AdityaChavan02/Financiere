import { describe, expect, it } from "vitest";
import {
  applyRules,
  type ConditionGroup,
  type EngineRule,
  type TxFacts,
  validateRuleShape,
} from "./ruleEngine.js";

const facts = (payee: string): TxFacts => ({
  payee,
  memo: "",
  notes: "",
  amountMinor: -10000n,
  isTransfer: false,
  kind: "standard",
  merchantId: null,
  categoryId: null,
  tagIds: [],
  accountId: "a",
  postedOn: "2026-04-01",
});
const rule = (op: string, value: string): EngineRule => ({
  id: "r",
  name: "",
  active: true,
  conditions: { match: "all", items: [{ field: "payee", op, value } as never] },
  actions: [{ type: "set_category", categoryId: "food" }],
  stopProcessing: false,
  effectiveDate: null,
});
const hit = (r: EngineRule, payee: string) => applyRules([r], facts(payee)).changes.categoryId === "food";

describe("has_word: whole words, however the bank writes the line", () => {
  it("does not match inside another word", () => {
    expect(hit(rule("has_word", "ola"), "COCA COLA")).toBe(false);
    expect(hit(rule("has_word", "uber"), "UBERDOODLE")).toBe(false);
  });
  it("matches a word inside bank punctuation, and several words in order", () => {
    expect(hit(rule("has_word", "swiggy"), "UPI-SWIGGY-swiggy@ybl-123456789012-PAYMENT")).toBe(true);
    expect(hit(rule("has_word", "amazon prime"), "AMAZON.IN - Prime membership")).toBe(false);
    expect(hit(rule("has_word", "amazon prime"), "Amazon Prime Video")).toBe(true);
  });
  it("an empty word matches nothing", () => {
    expect(hit(rule("has_word", ""), "anything")).toBe(false);
  });
  it("contains still matches letters anywhere", () => {
    expect(hit(rule("contains", "ola"), "COCA COLA")).toBe(true);
  });
});

describe("pattern rules are gone", () => {
  it("an old pattern operator matches nothing, and a new one is refused", () => {
    expect(hit(rule("regex", ".*"), "anything")).toBe(false);
    const g: ConditionGroup = { match: "all", items: [{ field: "payee", op: "regex", value: "a" } as never] };
    expect(validateRuleShape(g, [{ type: "exclude" }])).toMatch(/Unknown text comparison/);
  });
});

describe("a rule can mark a SIP as saving", () => {
  it("accepts investment_contribution and rejects an unknown kind", () => {
    const g: ConditionGroup = { match: "all", items: [{ field: "payee", op: "has_word", value: "sip" }] };
    expect(validateRuleShape(g, [{ type: "set_kind", kind: "investment_contribution" }])).toBeNull();
    expect(validateRuleShape(g, [{ type: "set_kind", kind: "bogus" as never }])).toMatch(/Unknown kind/);
    const r: EngineRule = {
      ...rule("has_word", "sip"),
      actions: [{ type: "set_kind", kind: "investment_contribution" }],
    };
    expect(applyRules([r], facts("GROWW SIP")).changes.kind).toBe("investment_contribution");
  });
});
