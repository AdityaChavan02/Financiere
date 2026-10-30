/**
 * English text to the sound symbols Kokoro speaks (prompt D1), written for this product: no espeak-ng, no phonemizer package
 * (both are GPL). Words come from the CMU Pronouncing Dictionary (BSD-style licence, Carnegie Mellon University); a word it
 * does not have is spelled by simple letter-to-sound rules; numbers and rupee amounts are said in words first.
 */

const ARPA: Record<string, string> = {
  AA: "ɑ", AE: "æ", AH: "ʌ", AO: "ɔ", AW: "W", AY: "I", B: "b", CH: "ʧ", D: "d", DH: "ð", EH: "ɛ", ER: "ɜɹ", EY: "A", F: "f", G: "ɡ",
  HH: "h", IH: "ɪ", IY: "i", JH: "ʤ", K: "k", L: "l", M: "m", N: "n", NG: "ŋ", OW: "O", OY: "Y", P: "p", R: "ɹ", S: "s", SH: "ʃ",
  T: "t", TH: "θ", UH: "ʊ", UW: "u", V: "v", W: "w", Y: "j", Z: "z", ZH: "ʒ",
};

/** One dictionary entry, "K AE1 T", as Kokoro's symbols with stress marks before the vowel. */
function fromArpabet(parts: string[]): string {
  let out = "";
  for (const p of parts) {
    const m = /^([A-Z]+)([012])?$/.exec(p);
    if (!m) continue;
    const base = m[1] as string;
    const stress = m[2];
    if (base === "AH" && stress === "0") out += "ə";
    else if (base === "ER" && stress === "0") out += "ɚ";
    else {
      if (stress === "1") out += "ˈ";
      else if (stress === "2") out += "ˌ";
      out += ARPA[base] ?? "";
    }
  }
  return out;
}

export type Dictionary = Map<string, string>;

/** Parses cmudict.dict text (its words are upper case; the keys here are lower case). The first pronunciation of each word is used. */
export function parseDictionary(text: string): Dictionary {
  const d: Dictionary = new Map();
  for (const line of text.split("\n")) {
    if (!line || line.startsWith(";")) continue;
    const sp = line.indexOf(" ");
    if (sp < 0) continue;
    const word = line.slice(0, sp).replace(/\(\d+\)$/, "").toLowerCase();
    if (!d.has(word)) d.set(word, fromArpabet(line.slice(sp + 1).trim().split(/\s+/)));
  }
  return d;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** 450 -> "four hundred and fifty"; Indian grouping above a thousand: 150000 -> "one lakh fifty thousand". */
export function numberToWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n < 20) return ONES[n] as string;
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${numberToWords(n % 100)}` : ""}`;
  const units: [number, string][] = [[10_000_000, "crore"], [100_000, "lakh"], [1000, "thousand"]];
  for (const [size, name] of units)
    if (n >= size) {
      const rest = n % size;
      return `${numberToWords(Math.floor(n / size))} ${name}${rest ? ` ${rest < 100 ? "and " : ""}${numberToWords(rest)}` : ""}`;
    }
  return String(n);
}

/** Amounts, numbers and a few symbols become words; everything else is left for the dictionary. */
export function expandText(text: string): string {
  return text
    .replace(/(?:₹|rs\.?\s?|inr\s?)\s*([\d,]+(?:\.\d+)?)/gi, (_, n: string) => `${amountWords(n)} rupees`)
    .replace(/([\d,]+(?:\.\d+)?)\s*(?:rupees|rs\.?|inr)\b/gi, (_, n: string) => `${amountWords(n)} rupees`)
    .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (_, d: string, m: string, y: string) => `${ordinal(Number(d))} of ${MONTHS[Number(m) - 1] ?? m}, ${numberToWords(Number(y))}`)
    .replace(/(\d+(?:\.\d+)?)\s*%/g, (_, n: string) => `${amountWords(n)} percent`)
    .replace(/\b[\d,]+(?:\.\d+)?\b/g, (n) => amountWords(n))
    .replace(/&/g, " and ");
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ORD_IRREGULAR: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
function ordinal(n: number): string {
  const w = numberToWords(n).split(" ");
  const last = w.pop() as string;
  w.push(ORD_IRREGULAR[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`));
  return w.join(" ");
}
function amountWords(n: string): string {
  const [whole, frac] = n.replace(/,/g, "").split(".");
  const w = numberToWords(Number(whole));
  return frac ? `${w} point ${[...frac].map((c) => ONES[Number(c)]).join(" ")}` : w;
}

// letter-to-sound for a word the dictionary does not have: crude, but it says something close
const LETTERS: Record<string, string> = {
  a: "æ", b: "b", c: "k", d: "d", e: "ɛ", f: "f", g: "ɡ", h: "h", i: "ɪ", j: "ʤ", k: "k", l: "l", m: "m", n: "n", o: "ɑ", p: "p", q: "k",
  r: "ɹ", s: "s", t: "t", u: "ʌ", v: "v", w: "w", x: "ks", y: "j", z: "z",
};
const DIGRAPHS: [string, string][] = [["sh", "ʃ"], ["ch", "ʧ"], ["th", "θ"], ["ph", "f"], ["ng", "ŋ"], ["ck", "k"], ["ee", "i"], ["oo", "u"], ["ai", "A"], ["ay", "A"], ["ou", "W"], ["ow", "W"]];
export function spell(word: string): string {
  let out = "";
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  for (let i = 0; i < w.length; ) {
    const dg = DIGRAPHS.find(([d]) => w.startsWith(d, i));
    if (dg) {
      out += dg[1];
      i += dg[0].length;
    } else {
      out += LETTERS[w[i] as string] ?? "";
      i++;
    }
  }
  return out;
}

/** Text in, Kokoro symbols out: words by dictionary, punctuation kept so the voice pauses where the text does. */
export function phonemizeEnglish(text: string, dict: Dictionary): string {
  const words = expandText(text).match(/[A-Za-z']+|[.,!?;:—…]/g) ?? [];
  let out = "";
  for (const raw of words) {
    if (/^[.,!?;:—…]$/.test(raw)) {
      out = `${out.trimEnd()}${raw} `;
      continue;
    }
    const w = raw.toLowerCase();
    out += `${dict.get(w) ?? dict.get(w.replace(/'s$/, "")) ?? spell(w)} `;
  }
  return out.trim();
}
