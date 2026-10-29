import { build } from "../generate.mjs";
import { augment } from "./paraphrase.mjs";
import { FRESH } from "./fresh.mjs";
import { embedder } from "../embed.mjs";
const [modelsDir, cache] = process.argv.slice(2);
const base = build({ perTemplate: 8, seed: 7 });
const embed = await embedder(modelsDir, cache);
const withV = async (rows) => { for (const d of rows) d.v = await embed(d.text); return rows; };
await withV(base);
const ti = (d) => Number(d.family.split("|")[2]);
const heldIn = base.filter((d) => ti(d) % 3 === 2); // unseen phrasings of the catalogue
const trainBase = base.filter((d) => ti(d) % 3 !== 2);
const aug = await withV(augment(trainBase, 10));
await withV(FRESH);
embed.flush();
console.log(`catalogue train ${trainBase.length}, + augmented ${aug.length}; held-out phrasings ${heldIn.length}; fresh human-style ${FRESH.length}`);
const classes = [...new Set(base.map((d) => d.intent))];
const idx = new Map(classes.map((c, i) => [c, i]));
const K = classes.length, D = 384;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
function train(rows, { epochs = 60, lr = 0.5, l2 = 1e-4 } = {}) {
  const W = Array.from({ length: K }, () => new Float64Array(D)); const b = new Float64Array(K);
  let s = 3; const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const order = rows.map((_, i) => i);
  for (let e = 0; e < epochs; e++) {
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const rate = lr / (1 + e * 0.05);
    for (let o = 0; o < order.length; o += 32) {
      const gW = Array.from({ length: K }, () => new Float64Array(D)); const gb = new Float64Array(K); const batch = order.slice(o, o + 32);
      for (const n of batch) { const r = rows[n]; const z = W.map((w, k) => dot(w, r.v) * 20 + b[k]); const m = Math.max(...z); const ex = z.map((x) => Math.exp(x - m)); const sum = ex.reduce((a, x) => a + x, 0); const y = idx.get(r.intent);
        for (let k = 0; k < K; k++) { const g = ex[k] / sum - (k === y ? 1 : 0); gb[k] += g; for (let d = 0; d < D; d++) gW[k][d] += g * r.v[d] * 20; } }
      for (let k = 0; k < K; k++) { b[k] -= rate * gb[k] / batch.length; for (let d = 0; d < D; d++) W[k][d] -= rate * (gW[k][d] / batch.length + l2 * W[k][d]); }
    }
  }
  return (v) => { const z = W.map((w, k) => dot(w, v) * 20 + b[k]); const m = Math.max(...z); const ex = z.map((x) => Math.exp(x - m)); const sum = ex.reduce((a, x) => a + x, 0); let best = 0; for (let k = 1; k < K; k++) if (ex[k] > ex[best]) best = k; return { intent: classes[best], p: ex[best] / sum }; };
}
function report(name, f, rows) {
  let ok = 0, wa = 0, nn = 0; const per = {}; const ans = [];
  for (const d of rows) { const a = f(d.v); const r = a.intent === d.intent; ok += r; if (d.intent === "none") { nn++; if (a.intent !== "none") wa++; } per[d.lang] ??= [0, 0]; per[d.lang][1]++; per[d.lang][0] += r; ans.push({ ...a, ok: r, d }); }
  console.log(`  ${name}: ${(100 * ok / rows.length).toFixed(1)}%  (${Object.entries(per).map(([l, [r, n]]) => `${l} ${(100 * r / n).toFixed(0)}%`).join(" ")})  action-for-none ${wa}/${nn}`);
  const lines = [0.5, 0.8, 0.9].map((th) => { const a = ans.filter((x) => x.p >= th); return `>=${th}: answers ${(100 * a.length / ans.length).toFixed(0)}% / ${(100 * a.filter((x) => x.ok).length / (a.length || 1)).toFixed(0)}% right`; });
  console.log("      " + lines.join("   "));
  return ans;
}
for (const [label, rows] of [["catalogue phrasings only", trainBase], ["+ synonym and framing augmentation", [...trainBase, ...aug]]]) {
  console.log(`\nTRAINED ON: ${label} (${rows.length})`);
  const f = train(rows);
  report("held-out phrasings from the catalogue", f, heldIn);
  const a = report("fresh human-style sentences", f, FRESH);
  const miss = a.filter((x) => !x.ok).slice(0, 6).map((x) => `"${x.d.text}" -> ${x.intent} (want ${x.d.intent})`);
  if (label.startsWith("+")) console.log("   some misses:\n     " + miss.join("\n     "));
}
