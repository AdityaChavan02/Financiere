import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HI } from "../../../tools/intent/data/frames-hi.mjs";
import { GOLD_HI } from "../../../tools/intent/data/gold-hi.mjs";
import { MR } from "../../../tools/intent/data/frames-mr.mjs";
import { GOLD_MR } from "../../../tools/intent/data/gold-mr.mjs";

const DEVANAGARI = /[ऀ-ॿ]/;
const classes = JSON.parse(readFileSync(join(__dirname, "..", "src", "agent", "intent-head.json"), "utf8")).classes as string[];
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

// batch 1 of each language: six training phrasings and five exam sentences per intent
const SETS = [
  { lang: "hi", train: HI, exam: GOLD_HI },
  { lang: "mr", train: MR, exam: GOLD_MR },
] as const;

describe.each(SETS)("$lang intent data, batch 1", ({ lang, train, exam }) => {
  it("covers every intent in the model, in both the training frames and the exam", () => {
    expect(Object.keys(train).sort()).toEqual([...classes].sort());
    expect(Object.keys(exam).sort()).toEqual([...classes].sort());
  });

  it("has six training phrasings and five exam sentences per intent", () => {
    for (const intent of classes) {
      expect(train[intent]?.length, `${lang} frames ${intent}`).toBe(6);
      expect(exam[intent]?.length, `${lang} exam ${intent}`).toBe(5);
    }
  });

  it("writes every sentence in Devanagari and leaves none empty", () => {
    for (const list of [...Object.values(train), ...Object.values(exam)])
      for (const t of list) {
        expect(t.trim().length, "empty sentence").toBeGreaterThan(0);
        expect(DEVANAGARI.test(t), t).toBe(true);
      }
  });

  it("never repeats a sentence, inside the training frames or inside the exam", () => {
    for (const set of [Object.values(train), Object.values(exam)]) {
      const all = set.flat().map(norm);
      expect(new Set(all).size).toBe(all.length);
    }
  });

  it("keeps the exam apart from the training frames", () => {
    const trained = new Set(Object.values(train).flat().map(norm));
    const shared = Object.values(exam).flat().filter((t) => trained.has(norm(t)));
    expect(shared).toEqual([]);
  });
});
