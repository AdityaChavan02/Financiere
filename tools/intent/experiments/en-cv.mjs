// How well does the head do on English phrasings it has never seen? Five-fold cross-validation over the hand-written
// set (each sentence is predicted by a head that was not trained on it), plus the separately written FRESH sentences.
import { build } from "../generate.mjs";
import { EN } from "../data-en.mjs";
import { embedder } from "../embed.mjs";
import { FRESH } from "./fresh.mjs";
import { fmt, makeHead, score } from "../head.mjs";
const [modelsDir, cache] = process.argv.slice(2);
const embed = await embedder(modelsDir, cache);
const en = Object.entries(EN).flatMap(([intent, list]) => list.map((text, i) => ({ text, intent, fold: i % 5 })));
const cat = build({ perTemplate: 4, seed: 7 }).filter((d) => d.lang === "en");
const fresh = FRESH.filter((d) => d.lang === "en");
for (const set of [en, cat, fresh]) for (const d of set) d.v = await embed(d.text);
embed.flush();
const classes = [...new Set([...Object.keys(EN), ...cat.map((d) => d.intent)])].sort();
const H = makeHead(classes);
for (const [label, extra] of [["hand-written only", []], ["hand-written + template catalogue", cat]]) {
  console.log(`\nTRAINED ON: ${label}`);
  const heldPred = [];
  for (let f = 0; f < 5; f++) {
    const m = H.train([...en.filter((d) => d.fold !== f), ...extra]);
    for (const d of en.filter((d) => d.fold === f)) heldPred.push({ ...d, ...H.predict(m, d.v) });
  }
  const rows = heldPred.map((d) => ({ v: null, intent: d.intent, got: d.intent === d.intent }));
  for (const bar of [0.5, 0.7, 0.9]) {
    let ok = 0, ans = 0, aok = 0;
    for (const d of heldPred) { const r = d.intent === en.find((e) => e.text === d.text).intent; }
    const truth = new Map(en.map((e) => [e.text, e.intent]));
    for (const d of heldPred) { const right = d.intent === truth.get(d.text); ok += right; if (d.p >= bar) { ans++; aok += right; } }
    console.log(`  cross-validated, bar ${bar}: raw ${(100 * ok / heldPred.length).toFixed(1)}%  answered ${(100 * ans / heldPred.length).toFixed(0)}% at ${(100 * aok / (ans || 1)).toFixed(1)}% right  (n=${heldPred.length})`);
  }
  const full = H.train([...en, ...extra]);
  console.log(fmt("FRESH English (separately written)", score(H.predict, full, fresh, 0.7)));
}

// where the cross-validated errors are
{
  const pairs = {}; const truth = new Map(en.map((e) => [e.text, e.intent]));
  for (let f = 0; f < 5; f++) {
    const m = H.train([...en.filter((d) => d.fold !== f), ...cat]);
    for (const d of en.filter((d) => d.fold === f)) { const a = H.predict(m, d.v); if (a.intent !== d.intent) { const k = `${d.intent} -> ${a.intent}`; pairs[k] = (pairs[k] ?? 0) + 1; } }
  }
  console.log("\nmost confused (cross-validated):\n" + Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => `  ${n}  ${k}`).join("\n"));
}
