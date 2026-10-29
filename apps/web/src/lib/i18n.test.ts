import { describe, expect, it } from "vitest";
import { LANGUAGES, translate } from "./i18n";
import { KEYS, TABLE } from "./locales";

describe("screen languages", () => {
  it("has every string in every language, and no blanks", () => {
    for (const l of LANGUAGES.filter((x) => x.code !== "en")) {
      const rows = TABLE[l.code];
      expect(rows, `${l.english} has a table`).toBeDefined();
      expect(rows?.length, `${l.english} has ${KEYS.length} entries`).toBe(KEYS.length);
      for (const [i, text] of (rows ?? []).entries()) expect(text.trim(), `${l.english}: ${KEYS[i]}`).not.toBe("");
    }
  });

  it("covers Hindi, Marathi and English plus the main language of the states", () => {
    const codes = LANGUAGES.map((l) => l.code);
    for (const c of ["en", "hi", "mr", "bn", "te", "ta", "gu", "kn", "ml", "or", "pa", "as", "ur", "kok", "ne"]) expect(codes).toContain(c);
  });

  it("shows English for anything without a translation, and for English itself", () => {
    expect(translate("hi", "Transactions")).toBe("लेनदेन");
    expect(translate("en", "Transactions")).toBe("Transactions");
    expect(translate("hi", "A sentence nobody translated")).toBe("A sentence nobody translated");
    expect(translate("zz", "Bills")).toBe("Bills");
  });

  it("does not leave English words in a translation where the script differs", () => {
    for (const l of LANGUAGES.filter((x) => x.code !== "en")) {
      const rows = TABLE[l.code] ?? [];
      const untranslated = rows.filter((t) => /^[A-Za-z &…]+$/.test(t));
      expect(untranslated, `${l.english} still English: ${untranslated.join(", ")}`).toEqual([]);
    }
  });
});
