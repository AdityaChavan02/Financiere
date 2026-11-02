/**
 * Taking the details out of a sentence (prompt A3): how much, which category, which bill, what to call something. Nothing is
 * invented: a detail that is not in the sentence, or that matches nothing in the household's own lists, comes back empty and
 * the caller asks for it. Amounts go through the one money reader (`parseMinor`) so a number is read the same everywhere.
 */
import { exponentOf, parseMinor } from "@financer/core";
import { asciiDigits, hindiAmountIn } from "./numbers-hi.js";
import { marathiAmountIn } from "./numbers-mr.js";

const MULT: Record<string, bigint> = {
  k: 1000n, thousand: 1000n, lakh: 100000n, lakhs: 100000n, lac: 100000n, lacs: 100000n, crore: 10000000n, crores: 10000000n, cr: 10000000n,
};

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000, lac: 100000, crore: 10000000 };

/** "four hundred and fifty" -> 450, "two lakh" -> 200000; null when the words are not a number. */
export function wordsToNumber(words: string[]): number | null {
  let total = 0;
  let current = 0;
  let any = false;
  for (const w of words) {
    if (w === "and") continue;
    if (w in UNITS) {
      current += UNITS[w] as number;
      any = true;
    } else if (w in SCALES) {
      const s = SCALES[w] as number;
      current = (current === 0 ? 1 : current) * s;
      if (s >= 1000) {
        total += current;
        current = 0;
      }
      any = true;
    } else return null;
  }
  return any ? total + current : null;
}

export interface Amount {
  minor: bigint;
  /** The words of the sentence the amount came from, so they can be taken out when looking for the rest. */
  span: string;
}

/**
 * The first amount in a sentence, in minor units. Ignores numbers that are dates or ordinals (5th, 1st), percentages, and
 * years written alone. "450", "Rs 450", "₹1,299", "rs. 90/-", "2k", "1.5 lakh", "four hundred and fifty rupees".
 */
export function extractAmount(text: string, currency = "INR"): Amount | null {
  const t = asciiDigits(text.normalize("NFKC"));
  const re = /(?:(?:₹|rs\.?|inr)\s*)?(\d[\d,]*(?:\.\d+)?)(?:\/-)?\s*(k|thousand|lakhs?|lacs?|crores?|cr)?(?![\w%]|\.\d)/gi;
  let m: RegExpExecArray | null = re.exec(t);
  while (m !== null) {
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 3).toLowerCase();
    const before = t.slice(Math.max(0, m.index - 1), m.index);
    const isOrdinal = /^(st|nd|rd|th)\b/.test(after);
    const isPercent = after.trim().startsWith("%") || /^\s*(percent|per cent)/i.test(t.slice(m.index + m[0].length));
    // a quantity of a thing, not money: "2 kg onions for 80", "2 litre milk 60"
    const isQuantity = /^\s*(kgs?|kilos?|kilograms?|g|gms?|grams?|ltrs?|litres?|liters?|l|ml|pcs?|pieces?|bottles?|packets?|packs?|dozens?|units?|nos|numbers?|boxes|cans?|eggs?|bags?|rolls?|hrs?|hours?|mins?|minutes?|days?|weeks?|months?|years?|times|km|kms|miles?)\b/i.test(t.slice(m.index + m[0].length));
    const num = (m[1] as string).replace(/,$/, "");
    if (!isOrdinal && !isPercent && !isQuantity && before !== "/" && before !== "." && !/\d/.test(before)) {
      const base = parseMinor(num, currency);
      if (base !== null) {
        const mult = m[2] ? (MULT[m[2].toLowerCase()] as bigint) : 1n;
        return { minor: base * mult, span: m[0] };
      }
    }
    m = re.exec(t);
  }
  // spelled out: the longest run of number words
  const words = t.toLowerCase().replace(/[^a-z\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
  let best: { n: number; span: string } | null = null;
  for (let i = 0; i < words.length; i++) {
    for (let j = words.length; j > i; j--) {
      const slice = words.slice(i, j);
      if (slice.every((w) => w === "and")) continue;
      const n = wordsToNumber(slice);
      if (n !== null && n > 0 && (!best || slice.length > best.span.split(" ").length)) best = { n, span: slice.join(" ") };
    }
    if (best) break;
  }
  // minor units of this currency: 100 to a rupee, 1 to a yen, 1000 to a dinar
  const unit = 10n ** BigInt(exponentOf(currency));
  if (best) return { minor: BigInt(best.n) * unit, span: best.span };
  // spoken Hindi or Hinglish: "चार सौ पचास", "char sau pachas", "ek lakh", "dedh sau rupaye"
  const hi = hindiAmountIn(t);
  if (hi) return { minor: BigInt(hi.rupees) * unit, span: hi.span };
  // spoken Marathi: "चारशे पन्नास", "charshe pannas", "दीडशे", "साडे तीनशे"
  const mr = marathiAmountIn(t);
  return mr ? { minor: BigInt(mr.rupees) * unit, span: mr.span } : null;
}

/** A number that is not money (an exchange rate, a rate of interest): the first decimal in the sentence. */
export function extractDecimal(text: string): string | null {
  const m = /(\d+(?:\.\d+)?)/.exec(text);
  return m ? (m[1] as string) : null;
}

// "&" is read as "and" on both sides: a spoken "food and dining" is the category "Food & dining"
const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/&/g, " and ").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

// words people use for what a household may have named differently
const GROUPS: string[][] = [
  ["food", "dining", "restaurant", "restaurants", "eating", "meals", "takeaway", "swiggy", "zomato"],
  ["groceries", "grocery", "vegetables", "veggies", "kirana", "supermarket", "milk"],
  ["fuel", "petrol", "diesel", "gas"],
  ["travel", "transport", "cab", "cabs", "taxi", "auto", "uber", "ola", "commute"],
  ["rent", "housing", "home"],
  ["electricity", "utilities", "utility", "power", "water", "internet", "broadband", "phone", "mobile"],
  ["medical", "medicine", "medicines", "health", "doctor", "pharmacy", "hospital"],
  ["shopping", "clothes", "clothing", "apparel", "fashion"],
  ["entertainment", "movies", "movie", "ott", "fun", "streaming"],
  ["education", "school", "fees", "tuition", "books"],
  ["insurance", "premium"],
];

export interface Named {
  id: string;
  name: string;
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0] as number;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j] as number;
      d[j] = Math.min((d[j] as number) + 1, (d[j - 1] as number) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length] as number;
}

/**
 * The item of a list that a sentence names, or null. Longest name found in the sentence wins; then a word the household's
 * name shares with the sentence; then a near spelling; then a group of everyday words (petrol, fuel, gas). Never a guess
 * between two equally good candidates: ties return null so the person is asked.
 */
export function findInText<T extends Named>(text: string, items: T[], skip: string[] = []): T | null {
  const t = ` ${norm(text)} `;
  const words = t.trim().split(" ").filter((w) => !skip.includes(w));
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const n = norm(item.name);
    if (!n) continue;
    let score = 0;
    if (t.includes(` ${n} `)) score = 100 + n.length;
    else if (n.split(" ").some((w) => w.length > 2 && words.includes(w))) {
      // the more of the name was said, the better the match ("food and dining" is Food & dining, not Dining out)
      const parts = n.split(" ").filter((w) => w !== "and");
      score = 60 + Math.round((parts.filter((w) => words.includes(w)).length / Math.max(parts.length, 1)) * 20);
    }
    else if (n.split(" ").some((w) => w.length > 4 && words.some((x) => x.length > 4 && distance(w, x) <= (Math.min(w.length, x.length) >= 8 ? 2 : 1)))) score = 50;
    else {
      const group = GROUPS.find((g) => g.some((w) => words.includes(w)) && g.some((w) => n.split(" ").includes(w) || n.includes(w)));
      if (group) score = 40;
    }
    if (score) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const [a, b] = scored;
  if (!a) return null;
  if (b && b.score === a.score && b.item.id !== a.item.id) return null;
  return a.item;
}

export const titleCase = (s: string) => s.trim().replace(/\s+/g, " ").replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/** The name being given to something new: the words after "called", "named", or the thing's own word. */
export function nameAfter(text: string, keywords: string[]): string | null {
  const t = text.trim().replace(/[.?!]+$/, "");
  const alt = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const m = new RegExp(`\\b(?:called|named|name(?:d)?|titled)\\s+["']?([^"']{2,40})["']?$`, "i").exec(t) ?? new RegExp(`\\b(?:${alt})\\s+(?:called\\s+|named\\s+|for\\s+|:\\s*)?["']?([^"']{2,40})["']?$`, "i").exec(t);
  const name = m?.[1]?.trim().replace(/^(a|an|the|my|new)\s+/i, "");
  return name && name.length >= 2 ? titleCase(name) : null;
}

/** What was paid for or who was paid: the words after on/for/at/to/from, without the amount. */
export function descriptionOf(text: string, amountSpan?: string): string {
  let t = text.trim();
  if (amountSpan) t = t.replace(amountSpan, " ");
  const m = /\b(?:on|for|at|to|from|towards)\s+(?:the\s+|a\s+|an\s+|my\s+)?([^,.;]{2,40})/i.exec(t);
  const raw = m?.[1] ?? t;
  return titleCase(
    raw
      .replace(/\b(today|yesterday|please|pls|kindly|just now|rupees|rs|inr|rupee|record it|add it|write that down|note it)\b/gi, " ")
      .replace(/[^\p{L}\p{N}\s&'-]/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}
