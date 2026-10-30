import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// the list generator is plain ESM at the repo root
import { PHRASES_PATH, listPath, render } from "../../../tools/voice/make-phrase-lists.mjs";

const data = JSON.parse(readFileSync(PHRASES_PATH, "utf8"));
const LANGS = ["en", "hi", "mr"] as const;
const DEVANAGARI = /[ऀ-ॿ]/;
const ENGLISH_ONLY = /^[A-Za-z0-9'’.,!?;:()\-–—\s&%/]+$/;

function texts(lang: string): string[] {
  const language = data.languages[lang];
  return Object.values(language.items).flatMap((list) => (list as unknown[]).map((item) => (typeof item === "string" ? item : (item as { text: string }).text)));
}

describe("the recording lists", () => {
  it("cover the same categories in every language, and every category has lines", () => {
    for (const lang of LANGS) {
      for (const cat of data.categories) {
        // paragraphs are longer, so there are fewer of them
        expect(data.languages[lang].items[cat.id].length, `${lang}/${cat.id}`).toBeGreaterThanOrEqual(cat.id === "paragraphs" ? 6 : 8);
      }
    }
  });

  it("have about 100 read lines and 10 spontaneous prompts per language", () => {
    for (const lang of LANGS) {
      expect(texts(lang).length).toBeGreaterThanOrEqual(100);
      expect(data.languages[lang].spontaneous.length).toBe(10);
    }
  });

  it("have no repeated line within a language", () => {
    for (const lang of LANGS) {
      const all = texts(lang);
      expect(new Set(all).size, lang).toBe(all.length);
    }
  });

  it("write Hindi and Marathi in Devanagari, and English in Latin letters", () => {
    for (const t of texts("hi")) expect(DEVANAGARI.test(t), t).toBe(true);
    for (const t of texts("mr")) expect(DEVANAGARI.test(t), t).toBe(true);
    for (const t of texts("en")) expect(ENGLISH_ONLY.test(t), t).toBe(true);
  });

  it("contain no digits, so that a speaker reads words, not numerals", () => {
    for (const lang of LANGS) for (const t of texts(lang)) expect(/[0-9०-९]/.test(t), t).toBe(false);
  });

  it("do not contain card, account or phone numbers, or the at sign", () => {
    for (const lang of LANGS) for (const t of texts(lang)) expect(/@|\bxx|\*\*|••/i.test(t), t).toBe(false);
  });

  it("mark roughly one line in four as measure-only, and never as spontaneous", () => {
    for (const lang of LANGS) {
      const md = render(data, lang);
      const uses = [...md.matchAll(/^\| [A-Z]{2}-\d{3} \| ([TM]) \|/gm)].map((m) => m[1]);
      const m = uses.filter((u) => u === "M").length;
      expect(uses.length).toBe(texts(lang).length);
      expect(m / uses.length).toBeGreaterThan(0.2);
      expect(m / uses.length).toBeLessThan(0.3);
    }
  });

  it("are the same files that are checked into docs/voice-recording", () => {
    for (const lang of LANGS) expect(readFileSync(listPath(lang), "utf8")).toBe(render(data, lang));
  });
});
