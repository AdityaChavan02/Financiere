import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expandHindi, numberToHindi, phonemizeHindi } from "../src/tts/phonemize-hi.js";
import { expandText, numberToWords, parseDictionary, phonemizeEnglish, spell } from "../src/tts/phonemize-en.js";

// The models folder holds the Kokoro vocabulary and the CMU dictionary (not in git). Tests that need them skip without it.
const MODELS = process.env.TEST_SPEECH_MODELS ?? "C:/Users/Aditya/Desktop/Financiere-models";
const HAS_MODELS = existsSync(join(MODELS, "kokoro", "tokenizer.json")) && existsSync(join(MODELS, "tts-data", "cmudict.dict"));

const DICT = parseDictionary(
  [
    ";;; a comment line is skipped",
    "HELLO  HH AH0 L OW1",
    "HELLO(2)  HH EH0 L OW1",
    "WORLD  W ER1 L D",
    "COFFEE  K AO1 F IY0",
    "RUPEES  R UW0 P IY1 Z",
    "THE  DH AH0",
  ].join("\n"),
);

describe("English phonemizer", () => {
  it("takes the first pronunciation and skips comments and variant numbers", () => {
    // OW is written as the single symbol O (Kokoro's vocabulary has no oʊ sequence)
    expect(DICT.get("hello")).toBe("həlˈO");
    expect(DICT.has("hello(2)")).toBe(false);
    expect(DICT.has(";;;")).toBe(false);
  });

  it("writes stress marks before the stressed vowel", () => {
    expect(phonemizeEnglish("hello world", DICT)).toBe("həlˈO wˈɜɹld");
    expect(phonemizeEnglish("coffee", DICT)).toBe("kˈɔfi");
  });

  it("keeps punctuation so the voice pauses where the text does", () => {
    expect(phonemizeEnglish("hello, world.", DICT)).toBe("həlˈO, wˈɜɹld.");
  });

  it("spells a word missing from the dictionary by letter rules", () => {
    expect(spell("ship")).toBe("ʃɪp");
  });

  it("says numbers in words, with Indian grouping", () => {
    expect(numberToWords(450)).toBe("four hundred and fifty");
    expect(numberToWords(1500)).toBe("one thousand five hundred");
    expect(numberToWords(85000)).toBe("eighty five thousand");
    expect(numberToWords(150000)).toBe("one lakh fifty thousand");
    expect(numberToWords(10000000)).toBe("one crore");
  });

  it("expands rupee amounts, percentages, dates and ampersands before the dictionary", () => {
    expect(expandText("₹450")).toBe("four hundred and fifty rupees");
    expect(expandText("Rs 2,50,000")).toBe("two lakh fifty thousand rupees");
    expect(expandText("12.5%")).toBe("twelve point five percent");
    expect(expandText("Food & drink")).toBe("Food  and  drink");
    expect(expandText("1/3/2026")).toBe("first of March, two thousand and twenty six");
  });
});

describe("Hindi phonemizer", () => {
  // Expected sounds were worked out from Hindi pronunciation, not copied from this code: the inherent "a" is dropped at
  // the end of a word and in the middle where Hindi drops it (aapki, kamal), and kept where it is spoken (kharch, kamal).
  const cases: [string, string][] = [
    ["आज", "aːʤ"],
    ["आपने", "aːpneː"],
    ["आपकी", "aːpkiː"],
    ["पचास", "pəʧaːs"],
    ["रुपये", "ɾʊpjeː"],
    ["पहली", "pəhliː"],
    ["कमल", "kəməl"],
    ["खर्च", "kʰəɾʧ"],
    ["किराने", "kɪɾaːneː"],
    ["तनख्वाह", "tənkʰʋaːh"],
    ["नमस्ते", "nəməsteː"],
    ["नमस्कार", "nəməskaːɾ"],
    ["काळ", "kaːl"],
    ["हैं", "hæː̃"],
  ];
  for (const [word, sounds] of cases)
    it(`${word} is ${sounds}`, () => {
      expect(phonemizeHindi(word)).toBe(sounds);
    });

  it("turns the danda into a full stop and keeps the words in order", () => {
    expect(phonemizeHindi("आज आपने खर्च किए।")).toBe("aːʤ aːpneː kʰəɾʧ kɪeː.");
  });

  it("says numbers and rupee amounts in words", () => {
    expect(numberToHindi(450)).toBe("चार सौ पचास");
    expect(numberToHindi(150000)).toBe("एक लाख पचास हज़ार");
    expect(expandHindi("₹450")).toBe("चार सौ पचास रुपये");
    expect(expandHindi("२००० रुपये")).toBe("दो हज़ार रुपये");
  });

  it("passes a Latin word to the English phonemizer when given one", () => {
    expect(phonemizeHindi("बजट Budget", (w) => `[${w}]`)).toBe("bəʤəʈ [Budget]");
  });
});

describe("symbols the voice can speak", () => {
  it.skipIf(!HAS_MODELS)("every symbol the phonemizers write is in Kokoro's vocabulary", () => {
    const vocab: Record<string, number> = JSON.parse(readFileSync(join(MODELS, "kokoro", "tokenizer.json"), "utf8")).model.vocab;
    const sample = [
      phonemizeEnglish("Your salary was credited on the first of the month, two thousand rupees.", DICT),
      phonemizeHindi("आपकी तनख्वाह पहली तारीख को आई। नमस्ते, आपका स्वागत है! बिजली का बिल दो हज़ार रुपये है और अगले हफ़्ते देना है। क्या आप सारांश सुनना चाहेंगे? कॉफ़ी के लिए पचहत्तर रुपये जोड़ें।"),
      phonemizeHindi("मेरे आने वाले बिल दिखाओ। आपने इस महीने पंद्रह सौ रुपये बचाए हैं। ये ठीक नहीं है कि काळ आया।"),
    ].join(" ");
    const missing = [...new Set([...sample])].filter((c) => c.trim() && vocab[c] === undefined);
    expect(missing).toEqual([]);
  });
});
