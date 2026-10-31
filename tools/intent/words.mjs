/**
 * A second, independent reader of the sentence: hashed word and word-pair features into a softmax. It catches exact
 * cue words ("import", "statement", "delete") that the sentence encoder blurs, and its probabilities are averaged with
 * the encoder head's. Pure arithmetic, no model files; works for any script because it hashes whatever text it sees.
 */
export const HASH = 4096;
const fnv = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

/** sparse features: word unigrams, word bigrams and 4-character pieces inside words (for slips and word endings) */
export function features(text) {
  const w = text.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const f = new Map();
  const add = (k, v) => { const i = fnv(k) % HASH; f.set(i, (f.get(i) ?? 0) + v); };
  w.forEach((x, i) => { add("u" + x, 1); if (i) add("b" + w[i - 1] + " " + x, 1); if (x.length > 4) for (let j = 0; j + 4 <= x.length; j++) add("c" + x.slice(j, j + 4), 0.3); });
  let n = 0; for (const v of f.values()) n += v * v; n = Math.sqrt(n) || 1;
  return [...f].map(([i, v]) => [i, v / n]);
}

export function makeWords(classes) {
  const K = classes.length; const idx = new Map(classes.map((c, i) => [c, i]));
  const logits = (m, f) => { const z = Float64Array.from(m.b); for (const [i, v] of f) for (let k = 0; k < K; k++) z[k] += m.W[k][i] * v; return z; };
  const probs = (m, f) => { const z = logits(m, f); const mx = Math.max(...z); const ex = Array.from(z, (x) => Math.exp(x - mx)); const s = ex.reduce((a, x) => a + x, 0); return ex.map((x) => x / s); };
  /** rows: { f (features), intent } */
  function train(rows, { epochs = 40, lr = 1.5, l2 = 1e-5, seed = 5 } = {}) {
    const W = Array.from({ length: K }, () => new Float64Array(HASH)); const b = new Float64Array(K);
    let s = seed; const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); const order = rows.map((_, i) => i);
    for (let e = 0; e < epochs; e++) {
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const rate = lr / (1 + e * 0.05);
      for (const n of order) {
        const r = rows[n]; const p = probs({ W, b }, r.f); const y = idx.get(r.intent); const wt = r.w ?? 1;
        for (let k = 0; k < K; k++) { const g = (p[k] - (k === y ? 1 : 0)) * wt; if (!g) continue; b[k] -= rate * g * 0.1; const Wk = W[k]; for (const [i, v] of r.f) Wk[i] -= rate * (g * v + l2 * Wk[i]); }
      }
    }
    return { W, b };
  }
  return { train, probs };
}
