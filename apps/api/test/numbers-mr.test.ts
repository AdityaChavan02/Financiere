import { describe, expect, it } from "vitest";
import { marathiAmountIn, marathiWordsToNumber } from "../src/agent/numbers-mr.js";
import { extractAmount } from "../src/agent/slots.js";

const w = (s: string) => s.split(" ");

describe("Marathi number words", () => {
  it("reads the words that differ from Hindi, in Devanagari and Roman letters", () => {
    expect(marathiWordsToNumber(w("दोन"))).toBe(2);
    expect(marathiWordsToNumber(w("sola"))).toBe(16);
    expect(marathiWordsToNumber(w("पन्नास"))).toBe(50);
    expect(marathiWordsToNumber(w("बावन्न"))).toBe(52);
    expect(marathiWordsToNumber(w("पंच्याहत्तर"))).toBe(75);
    expect(marathiWordsToNumber(w("नव्व्याण्णव"))).toBe(99);
  });
  it("builds amounts with the fused hundreds, thousands, lakhs and crores", () => {
    expect(marathiWordsToNumber(w("चारशे पन्नास"))).toBe(450);
    expect(marathiWordsToNumber(w("charshe pannas"))).toBe(450);
    expect(marathiWordsToNumber(w("शंभर"))).toBe(100);
    expect(marathiWordsToNumber(w("दोन हजार पाचशे"))).toBe(2500);
    expect(marathiWordsToNumber(w("एक लाख वीस हजार"))).toBe(120000);
    expect(marathiWordsToNumber(w("तीन कोटी"))).toBe(30000000);
  });
  it("reads दीड, अडीच, सव्वा and साडे", () => {
    expect(marathiWordsToNumber(w("दीड हजार"))).toBe(1500);
    expect(marathiWordsToNumber(w("अडीच लाख"))).toBe(250000);
    expect(marathiWordsToNumber(w("सव्वा हजार"))).toBe(1250);
    expect(marathiWordsToNumber(w("साडे तीन हजार"))).toBe(3500);
    expect(marathiWordsToNumber(w("साडेतीन हजार"))).toBe(3500);
  });
  it("refuses a run with a word that is not a number", () => {
    expect(marathiWordsToNumber(w("चारशे चहा"))).toBeNull();
    expect(marathiWordsToNumber(w("दीड"))).toBeNull();
  });
  it("finds an amount in a sentence only when it has a hundred-or-more word or a rupee word after it", () => {
    expect(marathiAmountIn("मी चारशे पन्नास रुपये दिले")).toEqual({ rupees: 450, span: "चारशे पन्नास" });
    expect(marathiAmountIn("मला दोन चहा हवेत")).toBeNull();
    expect(marathiAmountIn("पन्नास रुपये")).toEqual({ rupees: 50, span: "पन्नास" });
  });
  it("is read by the one amount reader after Hindi, and never changes what Hindi reads", () => {
    expect(extractAmount("चारशे पन्नास रुपये खर्च केले")?.minor).toBe(45_000n);
    expect(extractAmount("चार सौ पचास रुपये खर्च किए")?.minor).toBe(45_000n);
    expect(extractAmount("तीन हजार भाडे")?.minor).toBe(300_000n);
  });
});
