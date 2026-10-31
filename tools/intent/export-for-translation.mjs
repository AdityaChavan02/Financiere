/**
 * Picks the English sentences to translate into the other languages (prompt B1): about N per intent, filled with varied details,
 * spread across all hand-written styles, never an exam sentence. Writes a JSON list of { text, intent }.
 *
 *   node tools/intent/export-for-translation.mjs <out.json> [per intent = 30]
 */
import { writeFileSync } from "node:fs";
import { READS } from "./data/frames-reads.mjs";
import { WRITES } from "./data/frames-writes.mjs";
import { MORE } from "./data/frames-more.mjs";
import { EXTRA } from "./data/frames-extra.mjs";
import { EXTRA2 } from "./data/frames-extra2.mjs";
import { EXTRA3 } from "./data/frames-extra3.mjs";
import { EXTRA4 } from "./data/frames-extra4.mjs";
import { EXTRA5 } from "./data/frames-extra5.mjs";
import { EXTRA6 } from "./data/frames-extra6.mjs";
import { EXTRA7 } from "./data/frames-extra7.mjs";
import { GOLD } from "./data/gold-en.mjs";
import { GOLD2 } from "./data/gold2-en.mjs";
import { GOLD3 } from "./data/gold3-en.mjs";
import { GOLD4 } from "./data/gold4-en.mjs";
import { GOLD5 } from "./data/gold5-en.mjs";
import { expand, rng } from "./data/slots.mjs";

const [out, perArg] = process.argv.slice(2);
const per = Number(perArg ?? 30);
const merge = (...sets) => { const o = {}; for (const s of sets) for (const [k, v] of Object.entries(s)) o[k] = [...(o[k] ?? []), ...v]; return o; };
const FRAMES = merge(READS, WRITES, MORE, EXTRA, EXTRA2, EXTRA3, EXTRA4, EXTRA5, EXTRA6, EXTRA7);
const norm = (t) => t.toLowerCase().replace(/\s+/g, " ").trim();
// every English exam is kept out, so nothing translated from here can leak an exam sentence into training
const exam = new Set([GOLD, GOLD2, GOLD3, GOLD4, GOLD5].flatMap((g) => Object.values(g).flat()).map(norm));
const all = expand(FRAMES, 2, 31).filter((d) => !exam.has(norm(d.text)));
const r = rng(99);
const byIntent = {};
for (const d of all) (byIntent[d.intent] ??= []).push(d);
const picked = [];
for (const [intent, rows] of Object.entries(byIntent)) {
  const shuffled = rows.map((d) => [r(), d]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  picked.push(...shuffled.slice(0, per));
}
writeFileSync(out, JSON.stringify(picked));
console.log(`${picked.length} sentences, ${Object.keys(byIntent).length} intents`);
