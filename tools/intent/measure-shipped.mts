/**
 * Measures the SHIPPED decision model (apps/api/src/agent/intent-head.json) on one exam, the way the product uses it:
 *   cd apps/api && npx tsx ../../tools/intent/measure-shipped.ts <exam name: gold6> [models dir]
 * Prints raw accuracy (top answer right), the share the product would act on (confidence at or above the bar), how often that
 * is right, and how many "none" sentences would have been acted on (must be 0).
 */
import { decide, loadIntentModel } from "../../apps/api/src/agent/intent-model.js";

const [name = "gold6", dir = "C:/Users/Aditya/Desktop/Financiere-models"] = process.argv.slice(2);
const file = { gold5: "gold5-en", gold6: "gold6-en" }[name] ?? `${name}-en`;
const mod = (await import(`./data/${file}.mjs`)) as Record<string, Record<string, string[]>>;
const exam = Object.values(mod)[0] as Record<string, string[]>;
const model = loadIntentModel(dir);
if (!model) throw new Error(`no model files under ${dir}`);
let n = 0;
let raw = 0;
let acted = 0;
let actedRight = 0;
let noneActed = 0;
let noneTotal = 0;
const wrong: string[] = [];
for (const [intent, list] of Object.entries(exam)) {
  for (const text of list) {
    const ranked = await model.rank(text);
    const top = ranked[0]?.intent ?? "none";
    const d = decide(model, ranked);
    n++;
    if (top === intent) raw++;
    else wrong.push(`${intent} <- ${top} (${(ranked[0]?.p ?? 0).toFixed(2)}): ${text}`);
    if (intent === "none") noneTotal++;
    if (d.kind === "act") {
      acted++;
      if (d.intent === intent) actedRight++;
      if (intent === "none") noneActed++;
    }
  }
}
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
console.log(`${name}: ${n} sentences`);
console.log(`raw accuracy ${pct(raw, n)} (${raw}/${n}); would act on ${pct(acted, n)}, right on ${pct(actedRight, acted)}; none acted on ${noneActed} of ${noneTotal}`);
if (process.env.SHOW_WRONG) console.log(wrong.join("\n"));
