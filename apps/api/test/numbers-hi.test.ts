import { describe, expect, it } from "vitest";
import { hindiAmountIn, hindiWordsToNumber } from "../src/agent/numbers-hi.js";
import { extractAmount } from "../src/agent/slots.js";

const w = (s: string) => s.split(" ");

describe("Hindi number words (C4 step 4)", () => {
  it("reads the irregular words from 1 to 99 in Devanagari and in Roman letters", () => {
    expect(hindiWordsToNumber(w("उन्नीस"))).toBe(19);
    expect(hindiWordsToNumber(w("unnis"))).toBe(19);
    expect(hindiWordsToNumber(w("पचास"))).toBe(50);
    expect(hindiWordsToNumber(w("ikyavan"))).toBe(51);
    expect(hindiWordsToNumber(w("निन्यानवे"))).toBe(99);
    expect(hindiWordsToNumber(w("pachhattar"))).toBe(75);
  });

  it("builds hundreds, thousands, lakhs and crores", () => {
    expect(hindiWordsToNumber(w("चार सौ पचास"))).toBe(450);
    expect(hindiWordsToNumber(w("char sau pachas"))).toBe(450);
    expect(hindiWordsToNumber(w("दो हज़ार पाँच सौ"))).toBe(2500);
    expect(hindiWordsToNumber(w("do hazaar paanch sau"))).toBe(2500);
    expect(hindiWordsToNumber(w("एक लाख बीस हज़ार"))).toBe(120000);
    expect(hindiWordsToNumber(w("ek lakh"))).toBe(100000);
    expect(hindiWordsToNumber(w("sau"))).toBe(100);
    expect(hindiWordsToNumber(w("तीन करोड़"))).toBe(30000000);
  });

  it("reads डेढ़, ढाई, सवा and साढ़े", () => {
    expect(hindiWordsToNumber(w("डेढ़ सौ"))).toBe(150);
    expect(hindiWordsToNumber(w("dhai sau"))).toBe(250);
    expect(hindiWordsToNumber(w("sava sau"))).toBe(125);
    expect(hindiWordsToNumber(w("साढ़े तीन सौ"))).toBe(350);
    expect(hindiWordsToNumber(w("dedh lakh"))).toBe(150000);
    expect(hindiWordsToNumber(w("dedh hazaar"))).toBe(1500);
  });

  it("refuses a run with a word that is not a number, or a fraction with nothing to apply to", () => {
    expect(hindiWordsToNumber(w("char sau chai"))).toBeNull();
    expect(hindiWordsToNumber(w("dedh"))).toBeNull();
    expect(hindiWordsToNumber(w("sadhe"))).toBeNull();
    expect(hindiWordsToNumber(w("hello"))).toBeNull();
  });
});

describe("a spoken Hindi amount inside a sentence", () => {
  it("is an amount only with a scale word or a rupee word", () => {
    expect(hindiAmountIn("chai ke liye char sau pachas likho")?.rupees).toBe(450);
    expect(hindiAmountIn("मैंने पचास रुपये दिए")?.rupees).toBe(50);
    expect(hindiAmountIn("auto ko bees rupaye diye")?.rupees).toBe(20);
    expect(hindiAmountIn("mujhe do chai chahiye")).toBeNull();
    expect(hindiAmountIn("ek kam hai")).toBeNull();
  });

  it("goes through the one amount reader, in paise, and Devanagari digits work", () => {
    expect(extractAmount("kharcha likho char sau pachas")?.minor).toBe(45000n);
    expect(extractAmount("एक लाख बीस हज़ार का goal")?.minor).toBe(12000000n);
    expect(extractAmount("खर्च ४५० रुपये")?.minor).toBe(45000n);
    expect(extractAmount("add 450 for coffee")?.minor).toBe(45000n);
    expect(extractAmount("four hundred and fifty rupees")?.minor).toBe(45000n);
    expect(extractAmount("mujhe do chai chahiye")).toBeNull();
  });
});
