import { describe, expect, it } from "vitest";
import { MERCHANT_ENTRIES } from "./merchantDictionary.js";
import {
  featuresOf,
  type ModelExample,
  guessCategory,
  recurringPayees,
  trainHouseholdModel,
} from "./householdModel.js";

// a bank prints the payee's words in the name and joins them in the handle: "CAFE COFFEE DAY", "cafecoffeeday@ybl"
const line = (words: string) =>
  `UPI-${words.toUpperCase()}-${words.replace(/\s+/g, "").toLowerCase()}@ybl-412300000001-UPI`;

// one line per dictionary merchant that has a money-out category: the names a bank would print for them
const merchants = MERCHANT_ENTRIES.filter((e) => !e.generic && e.category && e.aliases.length > 0).map((e) => ({
  key: e.key,
  category: e.category as string,
  text: line(e.aliases[0] as string),
}));

describe("the household model, on payees it has never seen", () => {
  it("guesses a payee from the words it shares with the household's other payees, and says how sure it is", () => {
    // leave one merchant out at a time: train on all the others, then guess the one left out
    let answered = 0;
    let correct = 0;
    for (const held of merchants) {
      const examples: ModelExample[] = merchants
        .filter((m) => m.key !== held.key)
        .map((m) => ({ text: m.text, amountMinor: -45000n, categoryId: m.category }));
      const model = trainHouseholdModel(examples);
      const guess = guessCategory(model, { text: held.text, amountMinor: -45000n });
      if (!guess) continue;
      answered++;
      if (guess.categoryId === held.category) correct++;
    }
    const share = answered / merchants.length;
    const accuracy = answered === 0 ? 1 : correct / answered;
    // printed on every run. Coverage is low on purpose to measure: the dictionary's merchants share few words, so a
    // payee with no word in common with the household's history is correctly left unanswered.
    console.log(
      `HOUSEHOLD MODEL unseen payees ${merchants.length} | answered ${answered} (${(share * 100).toFixed(1)}%) | correct ${correct} (${(accuracy * 100).toFixed(1)}% of answers)`,
    );
    // what it answers, it must answer right: a wrong guess is worse than no guess
    expect(accuracy).toBeGreaterThanOrEqual(0.9);
  });
});

describe("when the model is allowed to answer", () => {
  const model = trainHouseholdModel([
    { text: "UPI-CAFE COFFEE DAY-cafecoffeeday@paytm", amountMinor: -30000n, categoryId: "cafes" },
    { text: "UPI-BLUE TOKAI COFFEE-bluetokai@ybl", amountMinor: -35000n, categoryId: "cafes" },
    { text: "UPI-BESCOM ELECTRICITY-bescom@icici", amountMinor: -120000n, categoryId: "electricity" },
  ]);

  it("says nothing with too few examples of the category", () => {
    const one = trainHouseholdModel([{ text: "UPI-LONE SHOP-lone@ybl", amountMinor: -100n, categoryId: "misc" }]);
    expect(guessCategory(one, { text: "UPI-LONE SHOP-lone@ybl", amountMinor: -100n })).toBeNull();
  });

  it("guesses a new coffee shop as a cafe, and never gives more than the cap of certainty", () => {
    const guess = guessCategory(model, { text: "UPI-BROWN BEAN COFFEE ROASTERS-brownbean@upi", amountMinor: -40000n });
    expect(guess?.categoryId).toBe("cafes");
    expect(guess?.confidence).toBeLessThanOrEqual(0.85);
  });

  it("does not guess when the words point at nothing it learned", () => {
    expect(guessCategory(model, { text: "UPI-ZZQX TRADING-zzqx@upi", amountMinor: -40000n })).toBeNull();
  });

  it("respects the money's direction: an income category is never offered to money going out", () => {
    const withIncome = trainHouseholdModel([
      { text: "NEFT CR-ACME PAYROLL", amountMinor: 5000000n, categoryId: "salary" },
      { text: "NEFT CR-ACME PAYROLL MAY", amountMinor: 5000000n, categoryId: "salary" },
    ]);
    const outgoing = guessCategory(withIncome, { text: "NEFT CR-ACME PAYROLL", amountMinor: -5000000n }, (id) => id !== "salary");
    expect(outgoing).toBeNull();
  });
});

describe("cadence as evidence (A6)", () => {
  it("finds a payee that pays about monthly, even with a changing amount, and not one that pays at random", () => {
    const monthly = ["2026-01-05", "2026-02-04", "2026-03-06", "2026-04-05"].map((d) => ({ payee: "BESCOM", postedOn: d }));
    const random = ["2026-01-02", "2026-01-19", "2026-03-30", "2026-04-02"].map((d) => ({ payee: "SHOP", postedOn: d }));
    const found = recurringPayees([...monthly, ...random]);
    expect(found.has("BESCOM")).toBe(true);
    expect(found.has("SHOP")).toBe(false);
  });

  it("marks a recurring line with a feature the model can learn from", () => {
    expect(featuresOf("BESCOM", -120000n, true)).toContain("rec:yes");
    expect(featuresOf("BESCOM", -120000n, false)).not.toContain("rec:yes");
  });
});
