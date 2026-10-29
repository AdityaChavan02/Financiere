// Which intents get mixed up, and how accurate is the choice of ACTION (several intents lead to the same action).
import { readFileSync } from "node:fs";
import { INTENTS } from "../catalogue.mjs";
import { build } from "../generate.mjs";
import { embedder } from "../embed.mjs";
const [modelsDir, cache] = process.argv.slice(2);
const head = JSON.parse(readFileSync(new URL("../../../apps/api/src/agent/intent-head.json", import.meta.url), "utf8"));
const target = Object.fromEntries(INTENTS.map((i) => [i.id, i.target])); target.none = "none";
const embed = await embedder(modelsDir, cache);
const rows = build({ perTemplate: 8, seed: 7 }).filter((d) => Number(d.family.split("|")[2]) % 3 === 2);
const pairs = {}; let ok = 0, tOk = 0;
for (const d of rows) {
  const v = await embed(d.text); const z = head.W.map((w, k) => w.reduce((s, x, i) => s + x * v[i], 0) * head.scale + head.b[k]);
  const best = z.indexOf(Math.max(...z)); const got = head.classes[best];
  ok += got === d.intent; tOk += target[got] === target[d.intent];
  if (got !== d.intent) { const k = `${d.intent} -> ${got}`; pairs[k] = (pairs[k] ?? 0) + 1; }
}
console.log(`(head trained on these too, so optimistic) intent ${(100 * ok / rows.length).toFixed(1)}%  action ${(100 * tOk / rows.length).toFixed(1)}%`);
console.log(Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${n}  ${k}`).join("\n"));
