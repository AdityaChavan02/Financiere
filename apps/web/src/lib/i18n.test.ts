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

describe("named parameters and plurals (F1.2)", () => {
  it("fills {name} placeholders and leaves an unknown one alone", async () => {
    const { t } = await import("./i18n");
    expect(t("{n} bills due", { n: 3 })).toBe("3 bills due");
    expect(t("Hello {name}, {missing}", { name: "Asha" })).toBe("Hello Asha, {missing}");
    expect(t("no placeholders")).toBe("no placeholders");
  });

  it("picks the singular by each language's rule: 0 is singular in Hindi and Bengali, not in English or Tamil", async () => {
    const { isSingular } = await import("./i18n");
    expect(isSingular("en", 1)).toBe(true);
    expect(isSingular("en", 0)).toBe(false);
    expect(isSingular("hi", 0)).toBe(true);
    expect(isSingular("hi", 1)).toBe(true);
    expect(isSingular("hi", 2)).toBe(false);
    expect(isSingular("bn", 0)).toBe(true);
    expect(isSingular("ta", 0)).toBe(false);
    expect(isSingular("mr", 1)).toBe(true);
    expect(isSingular("ur", 1)).toBe(true);
  });

  it("tn writes a count with its noun", async () => {
    const { tn } = await import("./i18n");
    expect(tn(1, "{n} bill due", "{n} bills due")).toBe("1 bill due");
    expect(tn(4, "{n} bill due", "{n} bills due")).toBe("4 bills due");
  });
});
