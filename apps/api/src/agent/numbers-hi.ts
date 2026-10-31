/**
 * Spoken Hindi amounts to digits (prompt C4, step 4): "चार सौ पचास" and "char sau pachas" are 450, "एक लाख बीस हज़ार" is 120000, "डेढ़ सौ"
 * is 150, "साढ़े तीन सौ" is 350. Hindi has an irregular word for every number from 1 to 99, so they are listed, in Devanagari and in
 * the spellings people type in Roman letters. A word that is not on the list makes the whole run "not a number": nothing is guessed.
 * The caller only trusts a run that has a scale word (सौ, हज़ार, लाख, करोड़) or is followed by a rupee word, so "दो चाय" is never an amount.
 */

/** 0 to 99: each entry is the number and every spelling accepted for it (Devanagari first, then Roman). */
const UNITS: [number, string][] = [
  [0, "शून्य shunya zero"], [1, "एक ek"], [2, "दो do"], [3, "तीन teen"], [4, "चार char chaar"], [5, "पांच पाँच paanch panch"], [6, "छह छः छे chhe chhah che"],
  [7, "सात saat sat"], [8, "आठ aath ath"], [9, "नौ nau"], [10, "दस das"], [11, "ग्यारह gyarah"], [12, "बारह barah"], [13, "तेरह terah"],
  [14, "चौदह chaudah"], [15, "पंद्रह पन्द्रह pandrah"], [16, "सोलह solah"], [17, "सत्रह satrah"], [18, "अठारह atharah"], [19, "उन्नीस unnis"],
  [20, "बीस bees"], [21, "इक्कीस ikkis"], [22, "बाईस बाइस baais bais"], [23, "तेईस teis"], [24, "चौबीस chaubis"], [25, "पच्चीस pachchis pachis"],
  [26, "छब्बीस chhabbis"], [27, "सत्ताईस sattais"], [28, "अट्ठाईस अठाईस atthais"], [29, "उनतीस untis"], [30, "तीस tees"], [31, "इकतीस ikatis"],
  [32, "बत्तीस battis"], [33, "तैंतीस taintis"], [34, "चौंतीस chauntis"], [35, "पैंतीस paintis"], [36, "छत्तीस chhattis"], [37, "सैंतीस saintis"],
  [38, "अड़तीस adtis"], [39, "उनतालीस untalis"], [40, "चालीस chalis"], [41, "इकतालीस iktalis"], [42, "बयालीस bayalis"], [43, "तैंतालीस taintalis"],
  [44, "चौवालीस चवालीस chavalis"], [45, "पैंतालीस paintalis"], [46, "छियालीस chhiyalis"], [47, "सैंतालीस saintalis"], [48, "अड़तालीस adtalis"],
  [49, "उनचास unchas"], [50, "पचास pachas"], [51, "इक्यावन ikyavan"], [52, "बावन bavan"], [53, "तिरपन tirpan"], [54, "चौवन chauvan"],
  [55, "पचपन pachpan"], [56, "छप्पन chhappan"], [57, "सत्तावन sattavan"], [58, "अट्ठावन अठावन atthavan"], [59, "उनसठ unsath"], [60, "साठ saath sath"],
  [61, "इकसठ iksath"], [62, "बासठ basath"], [63, "तिरसठ tirsath"], [64, "चौंसठ chaunsath"], [65, "पैंसठ painsath"], [66, "छियासठ chhiyasath"],
  [67, "सड़सठ sadsath"], [68, "अड़सठ adsath"], [69, "उनहत्तर unhattar"], [70, "सत्तर sattar"], [71, "इकहत्तर ikhattar"], [72, "बहत्तर bahattar"],
  [73, "तिहत्तर tihattar"], [74, "चौहत्तर chauhattar"], [75, "पचहत्तर pachhattar"], [76, "छिहत्तर chhihattar"], [77, "सतहत्तर सतत्तर satattar"],
  [78, "अठहत्तर athhattar"], [79, "उन्यासी unyasi"], [80, "अस्सी assi"], [81, "इक्यासी ikyasi"], [82, "बयासी bayasi"], [83, "तिरासी tirasi"],
  [84, "चौरासी chaurasi"], [85, "पचासी pachasi"], [86, "छियासी chhiyasi"], [87, "सत्तासी sattasi"], [88, "अट्ठासी अठासी atthasi"], [89, "नवासी navasi"],
  [90, "नब्बे nabbe"], [91, "इक्यानवे ikyanve"], [92, "बानवे banve"], [93, "तिरानवे tiranve"], [94, "चौरानवे chauranve"], [95, "पचानवे pachanve"],
  [96, "छियानवे chhiyanve"], [97, "सत्तानवे sattanve"], [98, "अट्ठानवे अठानवे atthanve"], [99, "निन्यानवे ninyanve"],
];
const SCALES: [number, string][] = [
  [100, "सौ sau sao"], [1000, "हजार हज़ार hazaar hazar hajar"], [100000, "लाख lakh lac"], [10000000, "करोड़ करोड crore karod"],
];
/** डेढ़ (1.5) and ढाई (2.5) stand for a whole count, सवा (1.25) a quarter over one. */
const FRACTIONS: [number, string][] = [[1.5, "डेढ़ डेढ dedh der"], [2.5, "ढाई dhai adhai"], [1.25, "सवा sava"]];
const HALF = new Set(["साढ़े", "साढे", "sadhe", "saadhe"]);
const SKIP = new Set(["और", "aur"]);
const RUPEE = new Set(["रुपये", "रुपए", "रूपये", "रुपया", "रू", "rupaye", "rupay", "rupaiye", "rupees", "rupee", "rs", "inr", "₹"]);

export const norm = (w: string) => w.normalize("NFKC").toLowerCase().replace(/़/g, "").replace(/[.,!?।]/g, "");
export const table = (rows: [number, string][]) =>
  new Map(rows.flatMap(([n, spellings]) => spellings.split(" ").map((s) => [norm(s), n] as const)));
/** The words of one language's numbers; Hindi's are below, Marathi's in numbers-mr.ts. The engine is the same. */
export interface NumberWords {
  unit: Map<string, number>;
  scale: Map<string, number>;
  fraction: Map<string, number>;
  /** a hundred written fused with its count in one word (Marathi दोनशे = 200); counts like a unit added to the run */
  fused?: Map<string, number>;
  half: Set<string>;
  skip: Set<string>;
  rupee: Set<string>;
}
/** The nukta is dropped from both sides, so हज़ार and हजार are the same word. */
export function foldNukta(m: Map<string, number>): Map<string, number> {
  for (const k of [...m.keys()]) m.set(norm(k), m.get(k) as number);
  return m;
}
const unit = foldNukta(table(UNITS));
const scale = foldNukta(table(SCALES));
const fraction = foldNukta(table(FRACTIONS));
const HINDI: NumberWords = { unit, scale, fraction, half: HALF, skip: SKIP, rupee: RUPEE };

/** The number-reading engine over one language's words. `wordsToNumber` needs no money cue; `amountIn` finds an amount in a sentence. */
export function numberReader(words: NumberWords): {
  wordsToNumber: (tokens: readonly string[]) => number | null;
  amountIn: (text: string) => { rupees: number; span: string } | null;
} {
  const { unit, scale, fraction, fused, half: HALF, skip: SKIP, rupee: RUPEE } = words;
  return { wordsToNumber: hindiWordsToNumber, amountIn: hindiAmountIn };

/** The number the words spell, or null when any of them is not a number word of this language. */
function hindiWordsToNumber(tokens: readonly string[]): number | null {
  let total = 0;
  let current = 0;
  let frac: number | null = null;
  let half = false;
  let any = false;
  let hasScale = false;
  for (const raw of tokens) {
    const w = norm(raw);
    if (!w || SKIP.has(w)) continue;
    if (HALF.has(w)) {
      half = true;
      continue;
    }
    if (fraction.has(w)) {
      frac = fraction.get(w) as number;
      any = true;
      continue;
    }
    if (unit.has(w)) {
      current += unit.get(w) as number;
      any = true;
      continue;
    }
    if (fused?.has(w)) {
      current += fused.get(w) as number;
      hasScale = true;
      any = true;
      continue;
    }
    if (scale.has(w)) {
      const s = scale.get(w) as number;
      // a fraction word, or "साढ़े" (and a half), or the count so far, or one
      const base = frac ?? (current > 0 ? current + (half ? 0.5 : 0) : 1);
      if (frac !== null && current > 0) return null; // "डेढ़ तीन सौ" is not a number
      const v = base * s;
      if (s >= 1000) {
        total += v;
        current = 0;
      } else current = v;
      frac = null;
      half = false;
      hasScale = true;
      any = true;
      continue;
    }
    return null;
  }
  if (!any || frac !== null || half) return null; // a fraction or "साढ़े" with nothing to apply to
  const n = total + current;
  return Number.isInteger(n) ? n : null; // whole rupees only: a spoken fraction such as "dedh sau" is always whole
}

/**
 * A spoken Hindi amount in a sentence, in rupees, or null. The longest run of number words counts, and only when it carries a scale
 * word or is followed by a rupee word: "दो चाय" or "ek chai" is never an amount.
 */
function hindiAmountIn(text: string): { rupees: number; span: string } | null {
  const tokens = text.normalize("NFKC").split(/\s+/).filter(Boolean);
  let best: { rupees: number; span: string; len: number } | null = null;
  for (let i = 0; i < tokens.length; i++) {
    for (let j = tokens.length; j > i; j--) {
      const run = tokens.slice(i, j);
      const n = hindiWordsToNumber(run);
      if (n === null || n <= 0) continue;
      const hasScale = run.some((w) => scale.has(norm(w)) || fused?.has(norm(w)));
      const cued = RUPEE.has(norm(tokens[j] ?? ""));
      if ((hasScale || cued) && (!best || run.length > best.len)) best = { rupees: n, span: run.join(" "), len: run.length };
    }
    if (best) break;
  }
  return best ? { rupees: best.rupees, span: best.span } : null;
}
}

const HINDI_READER = numberReader(HINDI);
/** The number the words spell, or null when any of them is not a Hindi number word. Needs no money cue; see `hindiAmountIn`. */
export const hindiWordsToNumber = HINDI_READER.wordsToNumber;
export const hindiAmountIn = HINDI_READER.amountIn;

/** Devanagari digits (४५०) to ASCII, so the one money reader can read them. */
export const asciiDigits = (s: string): string => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
