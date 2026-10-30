import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadLanguage, translate } from "./i18n";

// the catalogue files are drafts from IndicTrans2 (MIT), checked for script only; a native reviewer signs each language off
const DIR = join(__dirname, "locales-data");
const SCRIPT: Record<string, RegExp> = {
  as: /[ঀ-৿]/, // Assamese uses the Bengali block
  bn: /[ঀ-৿]/,
  gu: /[઀-૿]/,
  hi: /[ऀ-ॿ]/,
  kn: /[ಀ-೿]/,
  kok: /[ऀ-ॿ]/,
  ml: /[ഀ-ൿ]/,
  mr: /[ऀ-ॿ]/,
  ne: /[ऀ-ॿ]/,
  or: /[଀-୿]/,
  pa: /[਀-੿]/,
  ta: /[஀-௿]/,
  te: /[ఀ-౿]/,
  ur: /[؀-ۿ]/,
};

const load = (code: string): Record<string, string> => JSON.parse(readFileSync(join(DIR, `${code}.json`), "utf8"));

describe("the screen catalogues (F1, drafts until a native reviewer signs them off)", () => {
  it("has one file per language, and nothing else", () => {
    expect(readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort()).toEqual(Object.keys(SCRIPT).sort());
  });

  for (const code of Object.keys(SCRIPT)) {
    it(`${code}: nearly every string is translated, none is blank, and the text is in the language's script`, () => {
      const rows = load(code);
      const entries = Object.entries(rows);
      expect(entries.length, "entries").toBeGreaterThan(1150);
      expect(entries.filter(([, t]) => !t.trim()), "blank translations").toEqual([]);
      const inScript = entries.filter(([, t]) => SCRIPT[code]!.test(t)).length;
      expect(inScript / entries.length, "share in the language's script").toBeGreaterThan(0.97);
    });
  }

  it("keeps placeholders intact (none in the source today; any added later must survive translation)", () => {
    for (const code of Object.keys(SCRIPT)) {
      for (const [en, t] of Object.entries(load(code))) {
        const holes = (en.match(/\{[a-zA-Z]+\}/g) ?? []).sort();
        expect((t.match(/\{[a-zA-Z]+\}/g) ?? []).sort(), `${code}: ${en}`).toEqual(holes);
      }
    }
  });

  it("shows a translation once its language is loaded, and English for anything without one", async () => {
    await loadLanguage("hi");
    const key = Object.keys(load("hi"))[0]!;
    expect(translate("hi", key)).toBe(load("hi")[key]);
    expect(translate("hi", "a sentence that is not in the catalogue")).toBe("a sentence that is not in the catalogue");
  });
});
