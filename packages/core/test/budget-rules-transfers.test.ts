import { describe, expect, it } from "vitest";
import {
  type Action,
  applyRules,
  attributeSpend,
  budgetLine,
  type ConditionGroup,
  carryForward,
  type EngineRule,
  isAmbiguous,
  monthsBetween,
  pairKey,
  parseRate,
  pickTransfers,
  previousMonth,
  suggestedDailyMinor,
  type TransferLeg,
  type TxFacts,
  transferCandidates,
  transferKindFor,
  validateRuleShape,
} from "../src/index.js";

describe("budget attribution", () => {
  it("counts a sub-category against its own budget, else its parent, and reports the rest as unbudgeted", () => {
    const parentOf = new Map<string, string | null>([
      ["food", null],
      ["groceries", "food"],
      ["dining", "food"],
      ["fruit", "groceries"],
      ["fuel", null],
    ]);
    const spent = new Map<string | null, bigint>([
      ["food", 100n],
      ["groceries", 200n],
      ["dining", 400n],
      ["fruit", 50n],
      ["fuel", 70n],
      [null, 9n],
    ]);
    // food and groceries are budgeted; dining is not; fruit sits under groceries
    const r = attributeSpend(spent, parentOf, new Set(["food", "groceries"]));
    expect(r.byBudgetedCategory.get("groceries")).toBe(250n); // groceries + fruit
    expect(r.byBudgetedCategory.get("food")).toBe(500n); // itself + dining (not groceries: it has its own budget)
    expect(r.unbudgeted.get("fuel")).toBe(70n);
    expect(r.unbudgeted.get(null)).toBe(9n);
  });

  it("survives a parent loop", () => {
    const parentOf = new Map<string, string | null>([
      ["a", "b"],
      ["b", "a"],
    ]);
    const r = attributeSpend(new Map([["a", 5n]]), parentOf, new Set());
    expect(r.unbudgeted.get("a")).toBe(5n);
  });
});

describe("rollover and lines", () => {
  it("carries unused money forward and never goes negative", () => {
    expect(
      carryForward([
        { budgetMinor: 1000n, spentMinor: 400n }, // +600
        { budgetMinor: 1000n, spentMinor: 1900n }, // 600+1000-1900 = -300 -> 0
        { budgetMinor: 1000n, spentMinor: 100n }, // 900
      ]),
    ).toBe(900n);
    expect(carryForward([])).toBe(0n);
    expect(carryForward([{ budgetMinor: 100n, spentMinor: 0n }], -50n)).toBe(100n);
  });

  it("separates what is left from what is free once unpaid bills are set aside", () => {
    const l = budgetLine({
      budgetMinor: 10_000n,
      rolledInMinor: 2_000n,
      spentMinor: 6_000n,
      billsReservedMinor: 7_000n,
    });
    expect(l.availableMinor).toBe(12_000n);
    expect(l.remainingMinor).toBe(6_000n);
    expect(l.freeMinor).toBe(-1_000n);
    expect(l.status).toBe("over");
    const ok = budgetLine({
      budgetMinor: 10_000n,
      rolledInMinor: 0n,
      spentMinor: 1_000n,
      billsReservedMinor: 0n,
    });
    expect(ok.status).toBe("ok");
    expect(
      budgetLine({ budgetMinor: 10_000n, rolledInMinor: 0n, spentMinor: 9_000n, billsReservedMinor: 0n })
        .status,
    ).toBe("warning");
  });

  it("suggests a daily amount only for the month in progress", () => {
    expect(suggestedDailyMinor(30_000n, "2026-06-21", "2026-06")).toBe(3_000n); // 10 days left incl. today
    expect(suggestedDailyMinor(30_000n, "2026-06-21", "2026-07")).toBeNull();
    expect(suggestedDailyMinor(-5n, "2026-06-21", "2026-06")).toBe(0n);
    expect(previousMonth("2026-01")).toBe("2025-12");
    expect(monthsBetween("2026-01", "2026-04")).toEqual(["2026-01", "2026-02", "2026-03"]);
  });
});

describe("rules engine", () => {
  const tx = (over: Partial<TxFacts> = {}): TxFacts => ({
    payee: "SWIGGY ORDER 123",
    memo: "",
    notes: "",
    amountMinor: -45_000n,
    isTransfer: false,
    kind: "standard",
    merchantId: null,
    categoryId: null,
    tagIds: [],
    accountId: "a1",
    postedOn: "2026-06-10",
    ...over,
  });
  const all = (...items: ConditionGroup["items"]): ConditionGroup => ({ match: "all", items });
  const rule = (
    id: string,
    conditions: ConditionGroup,
    actions: Action[],
    extra: Partial<EngineRule> = {},
  ): EngineRule => ({
    id,
    name: id,
    active: true,
    conditions,
    actions,
    stopProcessing: false,
    effectiveDate: null,
    ...extra,
  });

  it("matches nested all/any groups on several fields", () => {
    const r = rule(
      "r1",
      all(
        { field: "payee", op: "contains", value: "swiggy" },
        {
          match: "any",
          items: [
            { field: "amount", op: "gt", value: "100000" },
            { field: "type", op: "equals", value: "expense" },
          ],
        },
      ),
      [{ type: "set_category", categoryId: "food" }],
    );
    expect(applyRules([r], tx()).changes.categoryId).toBe("food");
    expect(applyRules([r], tx({ payee: "ZOMATO" })).changes.categoryId).toBeUndefined();
    expect(applyRules([r], tx({ amountMinor: 45_000n })).changes.categoryId).toBeUndefined(); // income, not expense
  });

  it("lets the first rule own an attribute, and a stop rule end the chain", () => {
    const first = rule("first", all({ field: "payee", op: "contains", value: "swiggy" }), [
      { type: "set_category", categoryId: "food" },
      { type: "add_tags", tagIds: ["t1"] },
    ]);
    const second = rule("second", all({ field: "payee", op: "contains", value: "order" }), [
      { type: "set_category", categoryId: "other" },
      { type: "add_tags", tagIds: ["t2"] },
    ]);
    const out = applyRules([first, second], tx());
    expect(out.changes.categoryId).toBe("food"); // first wins
    expect(out.changes.addTagIds).toEqual(["t1"]); // tags are claimed too, so the second rule's tag is skipped
    expect(out.matched[1]?.skipped).toContain("category");

    const stop = rule(
      "stop",
      all({ field: "payee", op: "contains", value: "swiggy" }),
      [{ type: "exclude" }],
      { stopProcessing: true },
    );
    const out2 = applyRules([stop, second], tx());
    expect(out2.changes.excluded).toBe(true);
    expect(out2.changes.categoryId).toBeUndefined();
  });

  it("never overwrites an attribute a person set by hand, unless told to", () => {
    const r = rule("r", all({ field: "payee", op: "contains", value: "swiggy" }), [
      { type: "set_category", categoryId: "food" },
    ]);
    const locked = new Set<"category">(["category"]);
    expect(applyRules([r], tx(), { locked }).changes.categoryId).toBeUndefined();
    expect(applyRules([r], tx(), { locked, ignoreLocks: true }).changes.categoryId).toBe("food");
  });

  it("honours the effective date, inactive rules, and treats an empty rule as matching nothing", () => {
    const dated = rule("d", all({ field: "payee", op: "contains", value: "swiggy" }), [{ type: "exclude" }], {
      effectiveDate: "2026-07-01",
    });
    expect(applyRules([dated], tx()).changes.excluded).toBeUndefined();
    const off = rule("o", all({ field: "payee", op: "contains", value: "swiggy" }), [{ type: "exclude" }], {
      active: false,
    });
    expect(applyRules([off], tx()).changes.excluded).toBeUndefined();
    const empty = rule("e", { match: "all", items: [] }, [{ type: "exclude" }]);
    expect(applyRules([empty], tx()).changes.excluded).toBeUndefined();
  });

  it("lets a later rule see what an earlier one added", () => {
    const a = rule("a", all({ field: "payee", op: "contains", value: "swiggy" }), [
      { type: "add_tags", tagIds: ["food"] },
    ]);
    const b = rule("b", all({ field: "tag", op: "equals", value: "food" }), [
      { type: "set_category", categoryId: "dining" },
    ]);
    expect(applyRules([a, b], tx()).changes.categoryId).toBe("dining");
  });

  it("validates shape: groups, no pattern rules, duplicate actions", () => {
    const good = all({ field: "payee", op: "contains", value: "x" });
    expect(validateRuleShape(good, [{ type: "exclude" }])).toBeNull();
    expect(validateRuleShape({ match: "all", items: [] }, [{ type: "exclude" }])).toMatch(/condition/);
    expect(validateRuleShape(good, [])).toMatch(/action/);
    expect(validateRuleShape(good, [{ type: "exclude" }, { type: "exclude" }])).toMatch(/once/);
    expect(
      validateRuleShape(all({ field: "payee", op: "regex", value: "(a+)+$" } as never), [{ type: "exclude" }]),
    ).toMatch(/Unknown text comparison/);
    const nested: ConditionGroup = all({
      match: "any",
      items: [{ match: "all", items: [{ field: "payee", op: "contains", value: "x" }] }],
    });
    expect(validateRuleShape(nested, [{ type: "exclude" }])).toMatch(/nested/);
    expect(
      validateRuleShape(all({ field: "amount", op: "gt", value: "12.5" }), [{ type: "exclude" }]),
    ).toMatch(/minor units/);
  });
});

describe("transfer matching", () => {
  const leg = (id: string, account: string, date: string, minor: bigint, currency = "INR"): TransferLeg => ({
    id,
    accountId: account,
    currency,
    date,
    amountMinor: minor,
  });

  it("pairs an equal and opposite amount in another account within the window", () => {
    const legs = [
      leg("out", "A", "2026-06-10", -500_000n),
      leg("in", "B", "2026-06-12", 500_000n),
      leg("x", "B", "2026-06-20", 500_000n),
    ];
    const c = transferCandidates(legs);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ inflowId: "in", outflowId: "out", dateDiffDays: 2 });
  });

  it("ignores the same account, other amounts, and rejected pairs", () => {
    const legs = [
      leg("out", "A", "2026-06-10", -500n),
      leg("in1", "A", "2026-06-10", 500n),
      leg("in2", "B", "2026-06-10", 400n),
    ];
    expect(transferCandidates(legs)).toHaveLength(0);
    const ok = [leg("out", "A", "2026-06-10", -500n), leg("in", "B", "2026-06-10", 500n)];
    expect(transferCandidates(ok, { rejected: new Set([pairKey("in", "out")]) })).toHaveLength(0);
  });

  it("matches across currencies only with a known rate and within tolerance", () => {
    const legs = [leg("out", "A", "2026-06-10", -8_325_000n), leg("in", "B", "2026-06-10", 99_000n, "USD")];
    expect(transferCandidates(legs)).toHaveLength(0); // no rate known: never guess
    const rate = parseRate("0.012") as bigint; // 1 INR = 0.012 USD -> 83,250.00 INR = 999.00 USD
    const hit = transferCandidates(legs, { rateFor: () => rate });
    expect(hit[0]?.crossCurrency).toBe(true);
    // 99,000 cents vs 99,900 expected: 0.9% off, inside 10%
    expect(hit[0]?.rateErrorBp).toBeLessThan(200);
    const far = [leg("out", "A", "2026-06-10", -8_325_000n), leg("in", "B", "2026-06-10", 50_000n, "USD")];
    expect(transferCandidates(far, { rateFor: () => rate })).toHaveLength(0);
  });

  it("uses each transaction once, closest date first, and flags ambiguity", () => {
    const legs = [
      leg("o1", "A", "2026-06-10", -1_000n),
      leg("o2", "A", "2026-06-13", -1_000n),
      leg("i1", "B", "2026-06-11", 1_000n),
    ];
    const c = transferCandidates(legs);
    const picked = pickTransfers(c);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.outflowId).toBe("o1"); // 1 day apart beats 2
    expect(isAmbiguous(picked[0] as NonNullable<(typeof picked)[0]>, c)).toBe(false); // best of the options
    const worse = c.find((x) => x.outflowId === "o2");
    expect(isAmbiguous(worse as NonNullable<typeof worse>, c)).toBe(true);
  });

  it("names the kind of movement from the destination account", () => {
    expect(transferKindFor("loan")).toBe("loan_payment");
    expect(transferKindFor("credit_card")).toBe("cc_payment");
    expect(transferKindFor("investment", "bank")).toBe("investment_contribution");
    expect(transferKindFor("investment", "crypto")).toBe("standard");
    expect(transferKindFor("bank", "bank")).toBe("standard");
  });
});
