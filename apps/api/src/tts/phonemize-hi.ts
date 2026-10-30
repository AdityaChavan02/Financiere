/**
 * Hindi (Devanagari) text to the sound symbols Kokoro speaks (prompt D1), by rules written for this product: the script is
 * nearly phonetic, so each letter has a sound, with the inherent "a" dropped where Hindi drops it (the end of a word, and
 * between two consonants), vowels nasalised for the dot and moon-dot, and numbers and rupee amounts said in words.
 * Marathi and the other Devanagari languages share most of these rules and are added once their voices exist.
 */

const CONS: Record<string, string> = {
  क: "k", ख: "kʰ", ग: "ɡ", घ: "ɡʰ", ङ: "ŋ", च: "ʧ", छ: "ʧʰ", ज: "ʤ", झ: "ʤʰ", ञ: "ɲ", ट: "ʈ", ठ: "ʈʰ", ड: "ɖ", ढ: "ɖʰ", ण: "ɳ",
  त: "t", थ: "tʰ", द: "d", ध: "dʰ", न: "n", प: "p", फ: "pʰ", ब: "b", भ: "bʰ", म: "m", य: "j", र: "ɾ", ल: "l", व: "ʋ", श: "ʃ", ष: "ʂ",
  स: "s", ह: "h",
  // retroflex lateral: Kokoro's symbol set has no ɭ, so the plain l (the voice has no separate sound for it)
  ळ: "l",
};
/** Words whose schwas the rules would drop wrongly; spelt out by hand. */
const LEXICON: Record<string, string> = { नमस्ते: "nəməsteː", नमस्कार: "nəməskaːɾ" };
// letters with a dot below (the nukta), written as one character or as a letter plus U+093C
const NUKTA: Record<string, string> = { क: "q", ख: "x", ग: "ɣ", ज: "z", फ: "f", ड: "ɽ", ढ: "ɽʰ" };
const NUKTA_SINGLE: Record<string, string> = { "क़": "q", "ख़": "x", "ग़": "ɣ", "ज़": "z", "ड़": "ɽ", "ढ़": "ɽʰ", "फ़": "f" };
const VOWELS: Record<string, string> = { अ: "ə", आ: "aː", इ: "ɪ", ई: "iː", उ: "ʊ", ऊ: "uː", ऋ: "ɾɪ", ए: "eː", ऐ: "æː", ओ: "oː", औ: "ɔː", ऑ: "ɔ", ऍ: "æ" };
const MATRAS: Record<string, string> = { "ा": "aː", "ि": "ɪ", "ी": "iː", "ु": "ʊ", "ू": "uː", "ृ": "ɾɪ", "े": "eː", "ै": "æː", "ो": "oː", "ौ": "ɔː", "ॉ": "ɔ", "ॅ": "æ" };
const VIRAMA = "्";
const NUKTA_MARK = "़";
const NASAL = ["ं", "ँ"];

interface Unit {
  /** the consonant's sound, or "" for a vowel on its own */
  c: string;
  /** the vowel that follows it: a sound, "" for none, or "a" for the inherent vowel (which may be dropped) */
  v: string;
  nasal?: boolean;
}

/** Splits a Devanagari word into consonant-vowel units. */
function units(word: string): Unit[] {
  const chars = [...word.normalize("NFC")];
  const out: Unit[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] as string;
    const nukta = chars[i + 1] === NUKTA_MARK;
    const sound = NUKTA_SINGLE[ch] ?? (nukta ? NUKTA[ch] : undefined) ?? CONS[ch];
    if (sound !== undefined) {
      if (nukta) i++;
      const next = chars[i + 1];
      if (next === VIRAMA) {
        out.push({ c: sound, v: "" });
        i++;
      } else if (next && MATRAS[next]) {
        out.push({ c: sound, v: MATRAS[next] as string });
        i++;
      } else out.push({ c: sound, v: "a" });
    } else if (VOWELS[ch]) out.push({ c: "", v: VOWELS[ch] as string });
    else if (NASAL.includes(ch) && out.length) (out[out.length - 1] as Unit).nasal = true;
    else if (ch === "ः" && out.length) out.push({ c: "h", v: "" });
  }
  return out;
}

/**
 * Drops the inherent "a" at the end of a word, and in the middle where Hindi drops it: between two sounded vowels
 * (aapki -> aapki, not aapaki) and before a consonant cluster that is not the word's last sound (tanakhwah -> tankhwah).
 * Right to left, so a dropped schwa is already gone when the one before it is judged.
 */
function dropSchwas(u: Unit[]): void {
  const last = u[u.length - 1];
  if (last && last.v === "a" && u.length > 1) last.v = "";
  for (let i = u.length - 2; i >= 1; i--) {
    const x = u[i] as Unit;
    if (x.v !== "a") continue;
    const before = (u[i - 1] as Unit).v;
    const after = (u[i + 1] as Unit).v;
    if (before !== "" && (after !== "" || i + 1 < u.length - 1)) x.v = "";
  }
}

const sound = (u: Unit): string => {
  const v = u.v === "a" ? "ə" : u.v;
  return `${u.c}${v}${u.nasal && v ? "̃" : u.nasal ? "n" : ""}`;
};

// ---- numbers: Hindi counts are irregular up to 99, so each has its word
const HI_UNITS = ["शून्य", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ", "दस", "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह", "सोलह", "सत्रह", "अठारह", "उन्नीस", "बीस", "इक्कीस", "बाईस", "तेईस", "चौबीस", "पच्चीस", "छब्बीस", "सत्ताईस", "अट्ठाईस", "उनतीस", "तीस", "इकतीस", "बत्तीस", "तैंतीस", "चौंतीस", "पैंतीस", "छत्तीस", "सैंतीस", "अड़तीस", "उनतालीस", "चालीस", "इकतालीस", "बयालीस", "तैंतालीस", "चौवालीस", "पैंतालीस", "छियालीस", "सैंतालीस", "अड़तालीस", "उनचास", "पचास", "इक्यावन", "बावन", "तिरपन", "चौवन", "पचपन", "छप्पन", "सत्तावन", "अट्ठावन", "उनसठ", "साठ", "इकसठ", "बासठ", "तिरसठ", "चौंसठ", "पैंसठ", "छियासठ", "सड़सठ", "अड़सठ", "उनहत्तर", "सत्तर", "इकहत्तर", "बहत्तर", "तिहत्तर", "चौहत्तर", "पचहत्तर", "छिहत्तर", "सतहत्तर", "अठहत्तर", "उनासी", "अस्सी", "इक्यासी", "बयासी", "तिरासी", "चौरासी", "पचासी", "छियासी", "सत्तासी", "अट्ठासी", "नवासी", "नब्बे", "इक्यानवे", "बानवे", "तिरानवे", "चौरानवे", "पंचानवे", "छियानवे", "सत्तानवे", "अट्ठानवे", "निन्यानवे"];

/** 450 -> "चार सौ पचास"; 150000 -> "एक लाख पचास हज़ार". */
export function numberToHindi(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n < 100) return HI_UNITS[n] as string;
  const units: [number, string][] = [[10_000_000, "करोड़"], [100_000, "लाख"], [1000, "हज़ार"], [100, "सौ"]];
  for (const [size, name] of units)
    if (n >= size) {
      const rest = n % size;
      return `${numberToHindi(Math.floor(n / size))} ${name}${rest ? ` ${numberToHindi(rest)}` : ""}`;
    }
  return String(n);
}

const DEVA_DIGITS = "०१२३४५६७८९";
/** Amounts and numbers become words; rupee signs become "रुपये". */
export function expandHindi(text: string): string {
  const latin = text.replace(/[०-९]/g, (d) => String(DEVA_DIGITS.indexOf(d)));
  return latin
    .replace(/(?:₹|रु\.?|rs\.?)\s*([\d,]+(?:\.\d+)?)/gi, (_, n: string) => `${num(n)} रुपये`)
    .replace(/([\d,]+(?:\.\d+)?)\s*(?:₹|रुपये|रुपए|rs\.?)/gi, (_, n: string) => `${num(n)} रुपये`)
    .replace(/[\d,]+(?:\.\d+)?/g, (n) => num(n));
}
function num(n: string): string {
  const [whole, frac] = n.replace(/,/g, "").split(".");
  return frac ? `${numberToHindi(Number(whole))} दशमलव ${[...frac].map((c) => HI_UNITS[Number(c)]).join(" ")}` : numberToHindi(Number(whole));
}

/** Hindi text in, Kokoro symbols out. Words not in Devanagari (a brand in Latin letters) are passed to `latin`, if given. */
export function phonemizeHindi(text: string, latin?: (w: string) => string): string {
  // the danda (।, U+0964) and double danda (॥, U+0965) are punctuation, so they are left out of the Devanagari run
  const words = expandHindi(text).match(/[ऀ-ॣ॰-ॿ]+|[A-Za-z']+|[.,!?;:—…।॥]/g) ?? [];
  let out = "";
  for (const w of words) {
    if (/^[.,!?;:—…।]$/.test(w)) {
      out = `${out.trimEnd()}${w === "।" ? "." : w} `;
      continue;
    }
    if (/^[A-Za-z']+$/.test(w)) {
      out += `${latin ? latin(w) : ""} `;
      continue;
    }
    const exact = LEXICON[w.normalize("NFC")];
    if (exact) {
      out += `${exact} `;
      continue;
    }
    const u = units(w);
    dropSchwas(u);
    out += `${u.map(sound).join("")} `;
  }
  return out.trim();
}
