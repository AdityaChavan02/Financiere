// Does averaging the encoder head with the word model help on phrasings it has not seen?
import { build } from "../generate.mjs";
import { EN } from "../data-en.mjs";
import { embedder } from "../embed.mjs";
import { FRESH } from "./fresh.mjs";
import { makeHead } from "../head.mjs";
import { features, makeWords } from "../words.mjs";
const [modelsDir, cache] = process.argv.slice(2);
const embed = await embedder(modelsDir, cache);
const en = Object.entries(EN).flatMap(([intent, list]) => list.map((text, i) => ({ text, intent, fold: i % 5 })));
const cat = build({ perTemplate: 4, seed: 7 }).filter((d) => d.lang === "en");
const fresh = FRESH.filter((d) => d.lang === "en");
for (const set of [en, cat, fresh]) for (const d of set) { d.v = await embed(d.text); d.f = features(d.text); }
embed.flush();
const classes = [...new Set([...Object.keys(EN), ...cat.map((d) => d.intent)])].sort();
const H = makeHead(classes), Wd = makeWords(classes);
const argmax = (p) => p.indexOf(Math.max(...p));
const report = (name, outs, truthOf) => {
  for (const bar of [0.5, 0.7, 0.9]) { let ok = 0, ans = 0, aok = 0; for (const { p, d } of outs) { const k = argmax(p); const right = classes[k] === truthOf(d); ok += right; if (p[k] >= bar) { ans++; aok += right; } }
    console.log(`  ${name.padEnd(22)} bar ${bar}: raw ${(100 * ok / outs.length).toFixed(1)}%  answered ${(100 * ans / outs.length).toFixed(0)}% at ${(100 * aok / (ans || 1)).toFixed(1)}% right`); }
};
const res = { enc: [], words: [], both: [] };
for (let f = 0; f < 5; f++) {
  const tr = [...en.filter((d) => d.fold !== f), ...cat];
  const a = H.train(tr), b = Wd.train(tr);
  for (const d of en.filter((d) => d.fold === f)) {
    const pa = H.probs(a, d.v), pb = Wd.probs(b, d.f);
    res.enc.push({ p: pa, d }); res.words.push({ p: pb, d }); res.both.push({ p: pa.map((x, i) => (x + pb[i]) / 2), d });
  }
}
console.log("cross-validated on 533 unseen hand-written sentences:");
for (const k of Object.keys(res)) report(k, res[k], (d) => d.intent);
const a = H.train([...en, ...cat]), b = Wd.train([...en, ...cat]);
console.log("\nFRESH English, separately written (n=" + fresh.length + "):");
report("both", fresh.map((d) => ({ d, p: H.probs(a, d.v).map((x, i) => (x + Wd.probs(b, d.f)[i]) / 2) })), (d) => d.intent);
