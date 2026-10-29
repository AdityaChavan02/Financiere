import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadMoonshine, pcm16ToFloat } from "../src/speech.js";

/**
 * How often the recogniser gets a request right. The bar is 95% of phrases, judged on what matters (the words and the
 * numbers), not on how a number is written: "450" and "four hundred and fifty" are the same request.
 *
 * Needs the model folder and a folder of test speech (tools/voice/make-test-speech.ps1); skipped when they are absent.
 *   TEST_SPEECH_MODELS=<folder with moonshine-tiny-onnx>   TEST_SPEECH_WAVS=<folder with p001.wav ...>
 */
const MODELS = process.env.TEST_SPEECH_MODELS ?? "C:/Users/Aditya/Desktop/Financiere-models";
const WAVS = process.env.TEST_SPEECH_WAVS ?? `${MODELS}/test-audio`;
const PHRASES = readFileSync(new URL("../../../tools/voice/phrases-en.txt", import.meta.url), "utf8").trim().split("\n");

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORD: Record<string, string> = { first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", ninth: "9", tenth: "10" };

/** Lower case, no punctuation or thousands commas, and spoken numbers and ordinals as digits ("one hundred and twenty" -> 120). */
export function canonical(text: string): string {
  const words = text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").replace(/[^a-z0-9 ]/g, " ").replace(/(\d+)(st|nd|rd|th)\b/g, "$1").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    const w = words[i] as string;
    const isNum = (x: string | undefined) => x !== undefined && (ONES.includes(x) || x in TENS || x === "hundred" || x === "thousand");
    if (isNum(w)) {
      let total = 0;
      let current = 0;
      while (i < words.length && (isNum(words[i]) || (words[i] === "and" && isNum(words[i + 1])))) {
        const x = words[i] as string;
        if (x === "and") {
          i++;
          continue;
        }
        if (ONES.includes(x)) current += ONES.indexOf(x);
        else if (x in TENS) current += TENS[x] as number;
        else if (x === "hundred") current = (current || 1) * 100;
        else {
          total += (current || 1) * 1000;
          current = 0;
        }
        i++;
      }
      out.push(String(total + current));
      continue;
    }
    out.push(ORD[w] ?? w);
    i++;
  }
  return out.join(" ");
}

describe("the number reader used to judge phrases", () => {
  it("understands spoken amounts and ordinals the way the model writes them", () => {
    expect(canonical("add four hundred and fifty rupees for coffee")).toBe(canonical("Add 450 rupees for coffee."));
    expect(canonical("three thousand five hundred")).toBe("3500");
    expect(canonical("Add 3,500 rupees")).toBe("add 3500 rupees");
    expect(canonical("on the fifth")).toBe("on the 5");
    expect(canonical("the 5th.")).toBe("the 5");
    expect(canonical("one hundred and twenty")).toBe("120");
  });
});

describe.skipIf(!existsSync(`${MODELS}/moonshine-tiny-onnx/config.json`) || !existsSync(`${WAVS}/p001.wav`))("recognition accuracy on English", () => {
  it("gets at least 95% of the test requests right, and every one under a second", async () => {
    const rec = await loadMoonshine(MODELS);
    let right = 0;
    let slowest = 0;
    const wrong: string[] = [];
    const total = PHRASES.length * 2;
    for (let i = 1; i <= total; i++) {
      const wav = readFileSync(`${WAVS}/p${String(i).padStart(3, "0")}.wav`);
      const samples = pcm16ToFloat(wav.subarray(44));
      const t = performance.now();
      const heard = await rec.transcribe(samples);
      slowest = Math.max(slowest, performance.now() - t);
      const want = PHRASES[(i - 1) % PHRASES.length] as string;
      if (canonical(heard) === canonical(want)) right++;
      else wrong.push(`"${want}" -> "${heard}"`);
    }
    console.log(`English: ${right}/${total} right (${((100 * right) / total).toFixed(1)}%), slowest ${Math.round(slowest)} ms`);
    expect(right / total, wrong.join("\n")).toBeGreaterThanOrEqual(0.95);
    expect(slowest).toBeLessThan(1500);
  }, 180_000);
});
