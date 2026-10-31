import { describe, expect, it } from "vitest";
import { type WordHead, wordReader } from "../src/agent/words.js";

/** A one-class reader: it only matters whether the language gate lets a sentence through (probabilities) or not (null). */
const head = (scripts: string[] | undefined, vocab: string[]): WordHead => ({
  scripts,
  vocab,
  b: [0],
  W: [[]],
});

describe("the word reader's language gate", () => {
  it("is quiet on a script it was not trained on, as before", () => {
    const r = wordReader(head(["Latin"], ["show", "balance"]));
    expect(r.probs("show balance")).not.toBeNull();
    expect(r.probs("बैलेंस दिखाओ")).toBeNull();
  });
  it("speaks for every script it was trained on once more languages are trained, with no code change", () => {
    const r = wordReader(head(["Latin", "Devanagari"], ["show", "balance", "बैलेंस", "दिखाओ"]));
    expect(r.probs("बैलेंस दिखाओ")).not.toBeNull();
    expect(r.probs("show balance")).not.toBeNull();
    expect(r.probs("இருப்பு காட்டு")).toBeNull();
  });
  it("still needs the words to be words it was trained on, in any script", () => {
    const r = wordReader(head(["Devanagari"], ["बैलेंस"]));
    expect(r.probs("कुछ अनजाना शब्द यहाँ")).toBeNull();
  });
  it("treats a script name it cannot test as matching nothing instead of throwing", () => {
    const r = wordReader(head(["Not A Script", "Nonexistent"], ["show"]));
    expect(r.probs("show")).toBeNull();
  });
});
