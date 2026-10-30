import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HI } from "../../../tools/intent/data/frames-hi.mjs";
import { GOLD_HI } from "../../../tools/intent/data/gold-hi.mjs";

const DEVANAGARI = /[ऀ-ॿ]/;
const classes = JSON.parse(readFileSync(join(__dirname, "..", "src", "agent", "intent-head.json"), "utf8")).classes as string[];
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

describe("Hindi intent data (B2, batch 1)", () => {
  it("covers every intent in the model, in both the training frames and the exam", () => {
    expect(Object.keys(HI).sort()).toEqual([...classes].sort());
    expect(Object.keys(GOLD_HI).sort()).toEqual([...classes].sort());
  });

  it("has six training phrasings and five exam sentences per intent", () => {
    for (const intent of classes) {
      expect(HI[intent]?.length, `frames ${intent}`).toBe(6);
      expect(GOLD_HI[intent]?.length, `exam ${intent}`).toBe(5);
    }
  });

  it("writes every sentence in Devanagari and leaves none empty", () => {
    for (const list of [...Object.values(HI), ...Object.values(GOLD_HI)])
      for (const t of list) {
        expect(t.trim().length, "empty sentence").toBeGreaterThan(0);
        expect(DEVANAGARI.test(t), t).toBe(true);
      }
  });

  it("never repeats a sentence, inside the training frames or inside the exam", () => {
    for (const set of [Object.values(HI), Object.values(GOLD_HI)]) {
      const all = set.flat().map(norm);
      expect(new Set(all).size).toBe(all.length);
    }
  });

  it("keeps the exam apart from the training frames", () => {
    const train = new Set(Object.values(HI).flat().map(norm));
    const shared = Object.values(GOLD_HI).flat().filter((t) => train.has(norm(t)));
    expect(shared).toEqual([]);
  });
});
