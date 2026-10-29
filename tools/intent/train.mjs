/**
 * Trains the decision model's head and writes apps/api/src/agent/intent-head.json.
 *
 *   node tools/intent/train.mjs <models-dir> <embedding-cache.json> <clinc.json>
 *
 * The encoder (multilingual-e5-small, MIT) is not changed; this trains the small layer that turns its 384 numbers into one
 * of the catalogue's intents or "none". Training data: the catalogue phrasings in four languages, a synonym/framing
 * augmentation of them, and human-written examples from CLINC150 (CC-BY 3.0, Larson et al. 2019) for the intents it covers
 * plus its out-of-scope requests as "none". Never trained on: the separately written FRESH sentences and CLINC's test
 * split. Those are the gate. The script exits non-zero when the gate is missed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { INTENTS } from "./catalogue.mjs";
import { build } from "./generate.mjs";
import { embedder } from "./embed.mjs";
import { augment } from "./experiments/paraphrase.mjs";
import { FRESH } from "./experiments/fresh.mjs";

const [modelsDir, cache, clincPath] = process.argv.slice(2);
const OUT = fileURLToPath(new URL("../../apps/api/src/agent/intent-head.json", import.meta.url));
const MAP = { spending_history: "spent_on", balance: "account_balance", bill_due: "upcoming_bills", bill_balance: "bills_summary", transfer: "transfer_money" };
const clinc = JSON.parse(readFileSync(clincPath, "utf8"));
const NONE_FROM_CLINC = 200;

const fromClinc = (rows) => rows.filter(([, l]) => MAP[l]).map(([text, l]) => ({ text, lang: "en", intent: MAP[l], src: "clinc" }));
const noneRows = (rows, n) => {
  const out = []; const step = Math.max(1, Math.floor(rows.length / n));
  for (let i = 0; i < rows.length && out.length < n; i += step) if (!MAP[rows[i][1]]) out.push({ text: rows[i][0], lang: "en", intent: "none", src: "clinc" });
  return out;
};

const base = build({ perTemplate: 8, seed: 7 });
const ti = (d) => Number(d.family.split("|")[2]);
const heldOut = base.filter((d) => ti(d) % 3 === 2);
const trainBase = base.filter((d) => ti(d) % 3 !== 2);
const aug = augment(trainBase, 10);
const clTrain = [...fromClinc(clinc.train), ...noneRows(clinc.train, NONE_FROM_CLINC), ...clinc.oos_train.map(([text]) => ({ text, lang: "en", intent: "none", src: "clinc" }))];
const clTest = [...fromClinc(clinc.test), ...noneRows(clinc.test, 150), ...clinc.oos_test.slice(0, 300).map(([text]) => ({ text, lang: "en", intent: "none", src: "clinc" }))];

const embed = await embedder(modelsDir, cache);
const withV = async (rows) => { for (const d of rows) d.v = await embed(d.text); return rows; };
for (const set of [base, aug, clTrain, clTest, FRESH]) await withV(set);
embed.flush();

const classes = [...new Set(base.map((d) => d.intent))].sort();
const idx = new Map(classes.map((c, i) => [c, i]));
const K = classes.length, D = 384, SCALE = 20;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
function softmax(W, b, v) { const z = W.map((w, k) => dot(w, v) * SCALE + b[k]); const m = Math.max(...z); const ex = z.map((x) => Math.exp(x - m)); const s = ex.reduce((a, x) => a + x, 0); return ex.map((x) => x / s); }
function train(rows, { epochs = 50, lr = 0.5, l2 = 1e-4 } = {}) {
  const W = Array.from({ length: K }, () => new Float64Array(D)); const b = new Float64Array(K);
  let s = 3; const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); const order = rows.map((_, i) => i);
  for (let e = 0; e < epochs; e++) {
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const rate = lr / (1 + e * 0.05);
    for (let o = 0; o < order.length; o += 32) {
      const gW = Array.from({ length: K }, () => new Float64Array(D)); const gb = new Float64Array(K); const batch = order.slice(o, o + 32);
      for (const n of batch) { const r = rows[n]; const p = softmax(W, b, r.v); const y = idx.get(r.intent);
        for (let k = 0; k < K; k++) { const g = p[k] - (k === y ? 1 : 0); gb[k] += g; for (let d = 0; d < D; d++) gW[k][d] += g * r.v[d] * SCALE; } }
      for (let k = 0; k < K; k++) { b[k] -= rate * gb[k] / batch.length; for (let d = 0; d < D; d++) W[k][d] -= rate * (gW[k][d] / batch.length + l2 * W[k][d]); }
    }
  }
  return { W, b };
}
const predict = (m, v) => { const p = softmax(m.W, m.b, v); let best = 0; for (let k = 1; k < K; k++) if (p[k] > p[best]) best = k; return { intent: classes[best], p: p[best] }; };

function score(name, m, rows, th) {
  let ok = 0, answered = 0, answeredOk = 0, noneAct = 0, none = 0;
  for (const d of rows) {
    const a = predict(m, d.v); const right = a.intent === d.intent; ok += right;
    if (a.p >= th) { answered++; answeredOk += right; }
    if (d.intent === "none") { none++; if (a.intent !== "none" && a.p >= th) noneAct++; }
  }
  const r = { name, n: rows.length, raw: ok / rows.length, coverage: answered / rows.length, precision: answered ? answeredOk / answered : 1, noneActed: noneAct, none };
  console.log(`  ${name.padEnd(34)} n=${String(r.n).padStart(5)}  raw ${(100 * r.raw).toFixed(1).padStart(5)}%  answered ${(100 * r.coverage).toFixed(0).padStart(3)}% at ${(100 * r.precision).toFixed(1)}% right  none->action ${noneAct}/${none}`);
  return r;
}

// 1. honest numbers: train without the held-out phrasings, then pick the confidence bar from them
const dev = train([...trainBase, ...aug, ...clTrain]);
const bar = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95].find((t) => score("(bar search) held-out phrasings", dev, heldOut, t).precision >= 0.95) ?? 0.9;
console.log(`\nconfidence bar chosen from held-out phrasings: ${bar}`);
const gate = [
  score("held-out catalogue phrasings", dev, heldOut, bar),
  score("fresh human-style sentences", dev, FRESH, bar),
  score("CLINC test (human, English)", dev, clTest.filter((d) => d.intent !== "none"), bar),
  score("CLINC test, not-ours (none)", dev, clTest.filter((d) => d.intent === "none"), bar),
  score("fresh Hindi/Marathi/Hinglish only", dev, FRESH.filter((d) => d.lang !== "en"), bar),
];

// which intents are confused, and how right the choice of ACTION is (several intents lead to the same action)
const target = Object.fromEntries(INTENTS.map((i) => [i.id, i.target])); target.none = "none";
{
  const pairs = {}; let tOk = 0;
  for (const d of heldOut) { const a = predict(dev, d.v); tOk += target[a.intent] === target[d.intent]; if (a.intent !== d.intent) { const k = d.intent + " -> " + a.intent; pairs[k] = (pairs[k] ?? 0) + 1; } }
  const worst = Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `  ${n}  ${k}`);
  console.log(`\nheld-out: right ACTION ${(100 * tOk / heldOut.length).toFixed(1)}%; most confused:\n${worst.join("\n")}`);
}

// 2. the shipped head learns from everything, including the held-out phrasings
const final = train([...base, ...aug, ...clTrain]);
const r4 = (x) => Math.round(x * 1e4) / 1e4;
writeFileSync(OUT, JSON.stringify({
  version: 1, encoder: "multilingual-e5-small", scale: SCALE, bar, ambiguousFloor: 0.2, classes,
  b: Array.from(final.b, r4), W: final.W.map((w) => Array.from(w, r4)),
  trainedOn: { catalogue: base.length, augmented: aug.length, clinc: clTrain.length, note: "CLINC150 (CC-BY 3.0, Larson et al. 2019)" },
  gate: gate.map((g) => ({ name: g.name, n: g.n, raw: r4(g.raw), coverage: r4(g.coverage), precision: r4(g.precision), noneActed: g.noneActed })),
}));
console.log(`\nwrote ${OUT} (${classes.length} classes)`);
// the gate: what is answered must be right, and a request that is not ours must never become an action
const fail = gate.filter((g) => g.precision < 0.9 || g.noneActed > 0);
if (fail.length) { console.log("GATE MISSED:", fail.map((g) => g.name).join(", ")); process.exit(1); }
console.log("gate passed");
