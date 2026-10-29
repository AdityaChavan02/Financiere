/** The trained layer on top of the sentence encoder: a softmax over the 384 numbers. Small enough to ship as JSON. */
export const SCALE = 20;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

export function makeHead(classes, D = 384) {
  const idx = new Map(classes.map((c, i) => [c, i]));
  const K = classes.length;
  const probs = (m, v) => {
    const z = m.W.map((w, k) => dot(w, v) * SCALE + m.b[k]);
    const mx = Math.max(...z); const ex = z.map((x) => Math.exp(x - mx)); const s = ex.reduce((a, x) => a + x, 0);
    return ex.map((x) => x / s);
  };
  /** rows: { v, intent, w? } where w is an optional weight for that row */
  function train(rows, { epochs = 60, lr = 0.5, l2 = 1e-4, seed = 3 } = {}) {
    const W = Array.from({ length: K }, () => new Float64Array(D)); const b = new Float64Array(K);
    let s = seed; const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); const order = rows.map((_, i) => i);
    for (let e = 0; e < epochs; e++) {
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const rate = lr / (1 + e * 0.05);
      for (let o = 0; o < order.length; o += 32) {
        const gW = Array.from({ length: K }, () => new Float64Array(D)); const gb = new Float64Array(K); const batch = order.slice(o, o + 32);
        for (const n of batch) {
          const r = rows[n]; const p = probs({ W, b }, r.v); const y = idx.get(r.intent); const wt = r.w ?? 1;
          for (let k = 0; k < K; k++) { const g = (p[k] - (k === y ? 1 : 0)) * wt; gb[k] += g; for (let d = 0; d < D; d++) gW[k][d] += g * r.v[d] * SCALE; }
        }
        for (let k = 0; k < K; k++) { b[k] -= rate * gb[k] / batch.length; for (let d = 0; d < D; d++) W[k][d] -= rate * (gW[k][d] / batch.length + l2 * W[k][d]); }
      }
    }
    return { W, b };
  }
  const predict = (m, v) => { const p = probs(m, v); let best = 0; for (let k = 1; k < K; k++) if (p[k] > p[best]) best = k; return { intent: classes[best], p: p[best], all: p }; };
  return { train, predict, probs, idx, K };
}

/** raw accuracy, and at a confidence bar: share answered, how often those are right, and none-turned-into-action count */
export function score(predict, m, rows, bar) {
  let ok = 0, answered = 0, aOk = 0, noneAct = 0, none = 0;
  for (const d of rows) {
    const a = predict(m, d.v); const right = a.intent === d.intent; ok += right;
    if (a.p >= bar) { answered++; aOk += right; }
    if (d.intent === "none") { none++; if (a.intent !== "none" && a.p >= bar) noneAct++; }
  }
  return { n: rows.length, raw: ok / rows.length, coverage: answered / rows.length, precision: answered ? aOk / answered : 1, noneActed: noneAct, none };
}
export const fmt = (name, r) => `  ${name.padEnd(36)} n=${String(r.n).padStart(5)}  raw ${(100 * r.raw).toFixed(1).padStart(5)}%  answered ${(100 * r.coverage).toFixed(0).padStart(3)}% at ${(100 * r.precision).toFixed(1)}% right  none->action ${r.noneActed}/${r.none}`;
