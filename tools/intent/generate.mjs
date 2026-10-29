/**
 * Expands the catalogue into labelled utterances. Every utterance carries its intent, its language and its "family"
 * (the template it came from), so an evaluation can hold out whole families: the model is then tested on phrasings it
 * has never seen, which is what a person will do on day one.
 *
 * Realistic noise is added on purpose, because the text arrives from a speech recogniser and from tired thumbs:
 * missing punctuation, spelled-out or digit numbers, filler words, a Hindi sentence with an English word in it,
 * several spellings of the same Hinglish word.
 */
import { INTENTS, SLOTS } from "./catalogue.mjs";

/** A small deterministic random generator, so the same data comes out every time. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];

const NUM_WORDS = { 50: "fifty", 120: "one hundred and twenty", 450: "four hundred and fifty", 2000: "two thousand", 5000: "five thousand", 250: "two hundred and fifty", 75: "seventy five" };
const HG_SPELL = [["kharch", ["kharch", "kharcha", "kharach"]], ["rupaye", ["rupaye", "rupay", "rupees", "rs"]], ["batao", ["batao", "bataao", "bata do"]], ["dikhao", ["dikhao", "dikha do", "dikhaiye"]], ["kitna", ["kitna", "kitnaa", "kitne"]], ["karo", ["karo", "kar do", "kijiye"]], ["mein", ["mein", "me", "mai"]]];
const FILLERS = { en: ["please", "hey Warren", "okay", "can you", "quickly"], hi: ["कृपया", "वॉरेन", "ज़रा", "जल्दी"], hg: ["please", "Warren", "zara", "jaldi", "bhai"], mr: ["कृपया", "वॉरेन", "जरा", "लवकर"] };

function fill(template, lang, r) {
  return template.replace(/\{(\w+)\}/g, (_, k) => {
    const s = SLOTS[k];
    if (!s) return "";
    if (k === "amt") {
      const a = pick(r, s.all);
      // a voice recogniser writes small round numbers either way
      return lang === "en" && NUM_WORDS[a] && r() < 0.25 ? NUM_WORDS[a] : a;
    }
    // a Hindi, Marathi or Hinglish sentence often has an English noun in it
    const useEnglish = lang !== "en" && s.en && r() < 0.25;
    const list = (useEnglish ? s.en : s[lang]) ?? s.all ?? s.en;
    return pick(r, list);
  });
}

function noise(text, lang, r) {
  let t = text;
  if (lang === "en" || lang === "hg") if (r() < 0.5) t = t.toLowerCase();
  if (r() < 0.6) t = t.replace(/[?.!,]/g, "");
  if (lang === "hg") for (const [w, alts] of HG_SPELL) if (r() < 0.5) t = t.replace(new RegExp(`\\b${w}\\b`, "g"), pick(r, alts));
  if (r() < 0.2) t = `${pick(r, FILLERS[lang])} ${t}`;
  else if (r() < 0.1) t = `${t} ${pick(r, FILLERS[lang])}`;
  return t.replace(/\s+/g, " ").trim();
}

/** @returns {{text:string,intent:string,lang:string,family:string,kind:string,target:string}[]} */
export function build({ perTemplate = 8, seed = 7 } = {}) {
  const r = rng(seed);
  const out = [];
  for (const it of INTENTS) {
    for (const lang of ["en", "hi", "hg", "mr"]) {
      const templates = it.t[lang] ?? [];
      templates.forEach((tpl, i) => {
        const family = `${it.id}|${lang}|${i}`;
        const seen = new Set();
        // slot-free templates (most "none" and screen phrases) have exactly one wording
        const tries = /\{/.test(tpl) ? perTemplate : 2;
        for (let n = 0; n < tries; n++) {
          const text = noise(fill(tpl, lang, r), lang, r);
          if (seen.has(text)) continue;
          seen.add(text);
          out.push({ text, intent: it.id, lang, family, kind: it.kind, target: it.target });
        }
      });
    }
  }
  return out;
}
