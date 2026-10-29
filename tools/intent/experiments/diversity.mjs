import { readFileSync } from "node:fs";
import { build } from "../generate.mjs";
import { FRESH } from "./fresh.mjs";
import { embedder } from "../embed.mjs";
const [modelsDir, cache, clincPath] = process.argv.slice(2);
const clinc = JSON.parse(readFileSync(clincPath, "utf8"));
const MAP = { spending_history: "spent_on", balance: "account_balance", bill_due: "upcoming_bills", bill_balance: "bills_summary", transfer: "transfer_money" };
const fromClinc = (rows, take = 1e9) => rows.map(([text, l]) => ({ text, lang: "en", intent: MAP[l] ?? "none", clinc: l })).filter((d) => d.intent !== "none" || !["balance", "income", "pay_bill"].includes(d.clinc));
const noneOf = (rows, n) => { const out = []; const step = Math.max(1, Math.floor(rows.length / n)); for (let i = 0; i < rows.length && out.length < n; i += step) if (!MAP[rows[i][1]]) out.push({ text: rows[i][0], lang: "en", intent: "none" }); return out; };
const clTrain = [...fromClinc(clinc.train.filter(([, l]) => MAP[l])), ...noneOf(clinc.train, Number(process.env.NONE ?? 1400)), ...clinc.oos_train.map(([text]) => ({ text, lang: "en", intent: "none" }))];
const clTest = [...fromClinc(clinc.test.filter(([, l]) => MAP[l])), ...noneOf(clinc.test, 400), ...clinc.oos_test.map(([text]) => ({ text, lang: "en", intent: "none" }))];
const ours = build({ perTemplate: 8, seed: 7 });
const embed = await embedder(modelsDir, cache);
const withV = async (rows) => { for (const d of rows) d.v = await embed(d.text); return rows; };
await withV(ours); await withV(clTrain); await withV(clTest); await withV(FRESH); embed.flush();
const classes = [...new Set(ours.map((d) => d.intent))]; const idx = new Map(classes.map((c, i) => [c, i])); const K = classes.length, D = 384;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
function train(rows, { epochs = 50, lr = 0.5, l2 = 1e-4 } = {}) {
  const W = Array.from({ length: K }, () => new Float64Array(D)); const b = new Float64Array(K);
  let s = 3; const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); const order = rows.map((_, i) => i);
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
function report(name, f, rows, only) {
  const rs = only ? rows.filter(only) : rows; let ok = 0, wa = 0, nn = 0; const ans = [];
  for (const d of rs) { const a = f(d.v); const r = a.intent === d.intent; ok += r; if (d.intent === "none") { nn++; if (a.intent !== "none") wa++; } ans.push({ ...a, ok: r }); }
  const th = [0.8, 0.9].map((t) => { const a = ans.filter((x) => x.p >= t); return `>=${t}: ${(100 * a.length / ans.length).toFixed(0)}% answered, ${(100 * a.filter((x) => x.ok).length / (a.length || 1)).toFixed(1)}% right`; }).join("   ");
  console.log(`   ${name.padEnd(44)} ${(100 * ok / rs.length).toFixed(1).padStart(5)}%  none->action ${wa}/${nn}   ${th}`);
}
console.log(`CLINC150 (CC-BY 3.0): ${clTrain.length} train, ${clTest.length} test; intents mapped: ${Object.entries(MAP).map(([a, b]) => `${a}->${b}`).join(", ")}`);
const mapped = (d) => d.intent !== "none";
for (const [label, rows] of [["OUR phrasings only", ours], ["OUR phrasings + 500 human-written CLINC examples (5 intents) + 1,500 'none'", [...ours, ...clTrain]]]) {
  console.log(`\nTRAINED ON: ${label}`);
  const f = train(rows);
  report("CLINC test, the 5 mapped intents (human-written)", f, clTest, mapped);
  report("CLINC test, 'none' (out of scope + other domains)", f, clTest, (d) => !mapped(d));
  report("fresh human-style sentences (all intents)", f, FRESH);
  report("fresh sentences, only the 5 mapped intents", f, FRESH, (d) => ["spent_on", "account_balance", "upcoming_bills", "bills_summary", "transfer_money"].includes(d.intent));
}
