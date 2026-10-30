/**
 * The language the screens are shown in. English is the source text and the fallback: anything without a translation
 * shows in English rather than blank. The choice is kept on this device. Urdu is written right to left.
 */
import { useSyncExternalStore } from "react";
import { KEYS, TABLE } from "./locales";

export interface Language {
  code: string;
  /** The language's own name, in its own script */
  native: string;
  english: string;
  rtl?: boolean;
  /** States and territories where it is the main language, for the picker's hint */
  where: string;
}

export const LANGUAGES: readonly Language[] = [
  { code: "en", native: "English", english: "English", where: "India-wide; Arunachal Pradesh, Meghalaya, Nagaland" },
  { code: "hi", native: "हिन्दी", english: "Hindi", where: "Uttar Pradesh, Bihar, Madhya Pradesh, Rajasthan, Haryana, Delhi, Himachal, Uttarakhand, Jharkhand, Chhattisgarh" },
  { code: "mr", native: "मराठी", english: "Marathi", where: "Maharashtra" },
  { code: "bn", native: "বাংলা", english: "Bengali", where: "West Bengal, Tripura" },
  { code: "te", native: "తెలుగు", english: "Telugu", where: "Andhra Pradesh, Telangana" },
  { code: "ta", native: "தமிழ்", english: "Tamil", where: "Tamil Nadu, Puducherry" },
  { code: "gu", native: "ગુજરાતી", english: "Gujarati", where: "Gujarat" },
  { code: "kn", native: "ಕನ್ನಡ", english: "Kannada", where: "Karnataka" },
  { code: "ml", native: "മലയാളം", english: "Malayalam", where: "Kerala, Lakshadweep" },
  { code: "or", native: "ଓଡ଼ିଆ", english: "Odia", where: "Odisha" },
  { code: "pa", native: "ਪੰਜਾਬੀ", english: "Punjabi", where: "Punjab" },
  { code: "as", native: "অসমীয়া", english: "Assamese", where: "Assam" },
  { code: "ur", native: "اردو", english: "Urdu", rtl: true, where: "Jammu and Kashmir, Telangana" },
  { code: "kok", native: "कोंकणी", english: "Konkani", where: "Goa" },
  { code: "ne", native: "नेपाली", english: "Nepali", where: "Sikkim" },
];

/** Languages whose screen text a native speaker has signed off (audit_reports/UI-REVIEW-<code>.md ticked). Until a code is here the picker says "draft translation". */
export const REVIEWED_LANGUAGES: ReadonlySet<string> = new Set<string>();

const STORE = "financiere.language";
const EVENT = "financiere:language";
const known = (c: string | null): c is string => !!c && LANGUAGES.some((l) => l.code === c);

/** True once the person has picked a language on this device (as opposed to the English default). */
export function languageChosen(): boolean {
  try {
    return known(localStorage.getItem(STORE));
  } catch {
    return false;
  }
}

export function currentLanguage(): string {
  try {
    const c = localStorage.getItem(STORE);
    return known(c) ? c : "en";
  } catch {
    return "en";
  }
}

// The wider catalogue: every complete sentence and label in the screens, per language, made by a translation model and
// kept as one file per language that is loaded only when that language is chosen. English is the key and the fallback.
const catalogues: Record<string, Record<string, string>> = {};
const loaders = import.meta.glob("./locales-data/*.json", { import: "default" }) as Record<string, () => Promise<Record<string, string>>>;

/** Loads a language's catalogue (once). A language without one still works through the core words in locales.ts. */
export async function loadLanguage(code: string): Promise<void> {
  if (code === "en" || catalogues[code]) return;
  const load = loaders[`./locales-data/${code}.json`];
  if (load) catalogues[code] = await load();
}

/** The screen text for a language: pure, so tests can check every language without a browser. */
export function translate(code: string, text: string): string {
  if (code === "en") return text;
  const i = (KEYS as readonly string[]).indexOf(text);
  if (i >= 0 && TABLE[code]?.[i]) return TABLE[code]?.[i] as string;
  return catalogues[code]?.[text] ?? text;
}

/** The translator for code that is not a React component (and for components, since the screen is rebuilt when the language changes). */
export function t(text: string, params?: Record<string, string | number>): string {
  const out = translate(currentLanguage(), text);
  // named parameters: "{n} bills due" with { n: 3 }; a name that is not given is left as it is
  return params ? out.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : out;
}

/** Languages whose singular also covers zero (Unicode CLDR: "one" is 0 or 1). The others use the singular for exactly 1. */
const ZERO_IS_ONE = new Set(["hi", "bn", "gu", "kn", "as", "pa"]);

/** Whether the singular form is the right one for n in this language. */
export function isSingular(code: string, n: number): boolean {
  if (code === "ur") return n === 1;
  return n === 1 || (n === 0 && ZERO_IS_ONE.has(code)) || (code === "pa" && n === 1);
}

/**
 * A count with its noun: tn(count, one, other) picks the form for the current language and fills {n}.
 * Both forms are registered screen strings, so each language translates the pair as two sentences.
 */
export function tn(n: number, one: string, other: string, params: Record<string, string | number> = {}): string {
  return t(isSingular(currentLanguage(), n) ? one : other, { n, ...params });
}

/** The same translator under the name the automatic rewrite uses: nothing in a component is called `trl`, so it cannot be shadowed. */
export const trl = t;

function apply(code: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = code;
  document.documentElement.dir = LANGUAGES.find((l) => l.code === code)?.rtl ? "rtl" : "ltr";
}

export function setLanguage(code: string): void {
  if (!known(code)) return;
  // the words are loaded first, so the screen is never shown half in English and half in the new language
  void loadLanguage(code).then(() => commitLanguage(code));
}

function commitLanguage(code: string): void {
  try {
    localStorage.setItem(STORE, code);
  } catch {
    /* kept for this visit only */
  }
  apply(code);
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
};

/** The screen's translator; the screen redraws when the language changes. */
export function useT(): (text: string) => string {
  const code = useSyncExternalStore(subscribe, currentLanguage, () => "en");
  return (text) => translate(code, text);
}

export function useLanguage(): string {
  return useSyncExternalStore(subscribe, currentLanguage, () => "en");
}

apply(currentLanguage());
/** Called once before the first screen is drawn, so a chosen language is there from the start. */
export const readyLanguage = () => loadLanguage(currentLanguage());
