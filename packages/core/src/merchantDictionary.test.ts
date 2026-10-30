import { describe, expect, it } from "vitest";
import { catalogueNodeByName, categoriseNarration } from "./categorise.js";
import { findMerchant, findMerchantByScan, MERCHANT_ENTRIES, normaliseText } from "./merchantDictionary.js";

describe("the merchant dictionary", () => {
  it("has at least 400 entries with unique keys", () => {
    expect(MERCHANT_ENTRIES.length).toBeGreaterThanOrEqual(400);
    const keys = MERCHANT_ENTRIES.map((e) => e.key);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it("only names categories that exist in the built-in tree, each exactly once", () => {
    const bad: string[] = [];
    for (const e of MERCHANT_ENTRIES)
      for (const name of [e.category, e.credit])
        if (name && !catalogueNodeByName(name)) bad.push(`${e.key} -> ${name}`);
    expect(bad).toEqual([]);
  });

  it("never files money going out under an income category, or money coming in under an expense one", () => {
    const bad: string[] = [];
    for (const e of MERCHANT_ENTRIES) {
      const out = e.category ? catalogueNodeByName(e.category) : undefined;
      const inn = e.credit ? catalogueNodeByName(e.credit) : undefined;
      if (out && out.kind === "income") bad.push(`${e.key}: out -> ${out.name}`);
      if (inn && inn.kind === "expense") bad.push(`${e.key}: in -> ${inn.name}`);
    }
    expect(bad).toEqual([]);
  });

  it("gives no spelling to two entries that disagree about where it goes", () => {
    const seen = new Map<string, { key: string; out: string | null; inn: string | null }>();
    const clashes: string[] = [];
    for (const e of MERCHANT_ENTRIES)
      for (const alias of e.aliases) {
        const was = seen.get(alias);
        if (was && was.key !== e.key && (was.out !== e.category || was.inn !== e.credit))
          clashes.push(`"${alias}": ${was.key} vs ${e.key}`);
        else seen.set(alias, { key: e.key, out: e.category, inn: e.credit });
      }
    expect(clashes).toEqual([]);
  });

  it("matches whole words only, longest brand first", () => {
    expect(findMerchant("AMAZON PRIME VIDEO")?.entry.key).toBe("primevideo");
    expect(findMerchant("AMAZON SELLER SERVICES")?.entry.key).toBe("amazon");
    expect(findMerchant("SWIGGY INSTAMART")?.entry.key).toBe("instamartcom");
    expect(findMerchant("DEBITING 12345")).toBeNull();
    expect(findMerchant("PRIMEMINISTER")).toBeNull();
    expect(normaliseText("H&M  Store")).toBe(" h m store ");
  });

  it("lets a brand beat a generic word", () => {
    expect(findMerchant("KFC RESTAURANT")?.entry.key).toBe("kfc");
    expect(findMerchant("SHARMA RESTAURANT")?.entry.generic).toBe(true);
  });
});

describe("named apparel and footwear chains are categorised from the dictionary, instantly", () => {
  const chains = ["WESTSIDE", "PANTALOONS", "RELIANCE TRENDS", "MAX FASHION", "SHOPPERS STOP", "LIFESTYLE STORES", "CENTRAL MALL", "FABINDIA", "DECATHLON", "ZUDIO", "MYNTRA", "AJIO", "BATA", "V MART", "BRAND FACTORY"];
  for (const name of chains) {
    it(`${name}, on a card line and on a UPI line`, () => {
      const card = categoriseNarration(`POS 4567XXXXXXXX1234 ${name} MUMBAI`, -150000n);
      const upi = categoriseNarration(`UPI-${name}-${name.replace(/ /g, "").toLowerCase()}@ybl-412300000001-UPI`, -150000n);
      expect(card.source).toBe("dictionary");
      expect(upi.source).toBe("dictionary");
      expect(card.categoryName).toBeTruthy();
    });
  }
});

describe("the indexed brand lookup agrees with a scan of the whole table", () => {
  it("on the dictionary's own spellings, alone and joined with noise, the same brand and spelling win", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const spellings = MERCHANT_ENTRIES.flatMap((e) => e.aliases);
    const noise = ["upi", "ref", "12345", "xx", "the", "park", "go", "pay", "mart", "zz", "pvrs", "cinemasx"];
    for (let i = 0; i < 2000; i++) {
      const parts: string[] = [];
      const n = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) {
        const pick = spellings[Math.floor(rnd() * spellings.length)] as string;
        const r = rnd();
        if (r < 0.5) parts.push(pick);
        else if (r < 0.7) parts.push(`${pick.split(" ")[0]}s`);
        else parts.push(noise[Math.floor(rnd() * noise.length)] as string);
      }
      const text = parts.join(rnd() < 0.5 ? " " : " - ");
      const fast = findMerchant(text);
      const scan = findMerchantByScan(text);
      expect({ text, key: fast?.entry.key ?? null, alias: fast?.alias ?? null }).toEqual({
        text,
        key: scan?.entry.key ?? null,
        alias: scan?.alias ?? null,
      });
    }
  });
});
