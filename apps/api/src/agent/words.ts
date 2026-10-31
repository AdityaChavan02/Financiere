/**
 * The decision model's second reader: hashed words and word pairs into a softmax. It must produce exactly the features
 * `tools/intent/words.mjs` trained on, so the two files change together (a test compares them).
 */
export const HASH = 4096;

const fnv = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

/** Sparse features of a sentence: [index, value] pairs, unit length. */
export function features(text: string): [number, number][] {
  const w = text
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const f = new Map<number, number>();
  const add = (k: string, v: number) => {
    const i = fnv(k) % HASH;
    f.set(i, (f.get(i) ?? 0) + v);
  };
  w.forEach((x, i) => {
    add(`u${x}`, 1);
    if (i) add(`b${w[i - 1]} ${x}`, 1);
    if (x.length > 4) for (let j = 0; j + 4 <= x.length; j++) add(`c${x.slice(j, j + 4)}`, 0.3);
  });
  let n = 0;
  for (const v of f.values()) n += v * v;
  n = Math.sqrt(n) || 1;
  return [...f].map(([i, v]) => [i, v / n]);
}

export interface WordHead {
  /** Scripts the reader was trained on ("Latin"): it stays quiet on text in any other script. */
  scripts?: string[];
  /** Every word the reader was trained on: a sentence mostly outside it is not its business. */
  vocab?: string[];
  b: number[];
  /** per class: flat [index, weight, index, weight, ...] */
  W: number[][];
}

export interface WordReader {
  /** Class probabilities, or null when the sentence has too few words the reader ever saw (another script, say). */
  probs(text: string): number[] | null;
}

/** Share of a sentence's letters in the reader's scripts below which it stays quiet (hashed buckets cannot tell known words from unknown). */
const MIN_SCRIPT = 0.8;
/** Share of a sentence's words that must be words it was trained on. */
const MIN_KNOWN = 0.6;

export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** The test for one script name ("Latin", "Devanagari", "Tamil"...), made once. A name that is not a plain script name matches nothing. */
const SCRIPT_TESTS = new Map<string, RegExp | null>();
function scriptTest(name: string): RegExp | null {
  if (!SCRIPT_TESTS.has(name)) {
    let re: RegExp | null = null;
    try {
      re = /^[A-Za-z_]{3,30}$/.test(name) ? new RegExp(`\\p{Script=${name}}`, "u") : null;
    } catch {
      re = null; // not a script the runtime knows
    }
    SCRIPT_TESTS.set(name, re);
  }
  return SCRIPT_TESTS.get(name) ?? null;
}

/** The language gate: the reader speaks for the scripts it was trained on, whatever they are, and is quiet on any other. */
function scriptShare(text: string, scripts: string[]): number {
  const tests = scripts.map(scriptTest).filter((re): re is RegExp => re !== null);
  let letters = 0;
  let inside = 0;
  for (const ch of text) {
    if (!/\p{L}/u.test(ch)) continue;
    letters++;
    if (tests.some((re) => re.test(ch))) inside++;
  }
  return letters ? inside / letters : 0;
}

export function wordReader(head: WordHead): WordReader {
  const scripts = head.scripts ?? ["Latin"];
  const vocab = head.vocab ? new Set(head.vocab) : null;
  return {
    probs(text) {
      if (scriptShare(text, scripts) < MIN_SCRIPT) return null;
      if (vocab) {
        const w = wordsOf(text);
        if (!w.length || w.filter((x) => vocab.has(x)).length / w.length < MIN_KNOWN) return null;
      }
      const f = features(text);
      if (!f.length) return null;
      const fm = new Map(f);
      const z = head.W.map((row, k) => {
        let s = head.b[k] as number;
        for (let j = 0; j < row.length; j += 2) {
          const idx = row[j] as number;
          const v = fm.get(idx);
          if (v !== undefined) s += (row[j + 1] as number) * v;
        }
        return s;
      });
      const mx = Math.max(...z);
      const ex = z.map((x) => Math.exp(x - mx));
      const sum = ex.reduce((a, x) => a + x, 0);
      return ex.map((x) => x / sum);
    },
  };
}
