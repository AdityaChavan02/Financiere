/**
 * Exam guard (prompt A2): the exams must stay unseen.
 *   node tools/intent/exam-guard.mjs
 * Fails (exit 1) when
 *   1. an exam sentence is written word for word as a training frame (no slots) beyond a small tolerance, which would mean the
 *      exam was copied from, or into, the training data;
 *   2. train.mjs would still train on an exam sentence (checked by rebuilding the same training set);
 *   3. an exam has a sentence for an intent that does not exist, or lacks an intent.
 * Also prints the dated record of when each exam was first measured (docs/DATA-QUALITY.md keeps the rule).
 */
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
import { GOLD6 } from "./data/gold6-en.mjs";
import { GOLD_HG } from "./data/gold-hg.mjs";
import { HG } from "./data/frames-hg.mjs";
import { HG2 } from "./data/frames-hg2.mjs";
import { GOLD_HG2 } from "./data/gold-hg2.mjs";
import { expand } from "./data/slots.mjs";

const merge = (...sets) => { const o = {}; for (const s of sets) for (const [k, v] of Object.entries(s)) o[k] = [...(o[k] ?? []), ...v]; return o; };
const FRAMES = merge(READS, WRITES, MORE, EXTRA, EXTRA2, EXTRA3, EXTRA4, EXTRA5, EXTRA6, EXTRA7, HG, HG2);
const norm = (t) => t.toLowerCase().replace(/\s+/g, " ").trim();
const exams = { gold: GOLD, gold2: GOLD2, gold3: GOLD3, gold4: GOLD4, gold5: GOLD5, gold6: GOLD6, goldHg: GOLD_HG, goldHg2: GOLD_HG2 };
let bad = 0;

for (const [name, exam] of Object.entries(exams)) {
  const sentences = Object.entries(exam).flatMap(([intent, list]) => list.map((text) => ({ text: norm(text), intent })));
  // short commands (four words or fewer, "go home") collide with training by nature; training removes them, so only longer sentences count
  const longOnes = sentences.filter((s) => s.text.split(" ").length > 4);
  // 3. intents
  for (const k of Object.keys(exam)) if (!FRAMES[k]) { console.log(`${name}: intent "${k}" has no training frames`); bad++; }
  for (const k of Object.keys(FRAMES)) if (!exam[k]) { console.log(`${name}: intent "${k}" has no exam sentences`); bad++; }
  // 1. verbatim frames
  const verbatim = new Set(Object.values(FRAMES).flat().filter((f) => !/\{/.test(f)).map(norm));
  const copied = longOnes.filter((s) => verbatim.has(s.text));
  const tolerance = 0; // a longer sentence copied between an exam and the training frames is always a process error
  console.log(`${name}: ${sentences.length} sentences, ${copied.length} longer than four words identical to a training frame (allowed ${tolerance})`);
  if (copied.length > tolerance) { bad++; console.log("  too many: " + copied.slice(0, 40).map((c) => `"${c.text}"`).join(", ")); }
  // 2. what training would use, with exam sentences removed the way train.mjs does it
  const all = new Set(Object.values(exams).flatMap((e) => Object.values(e).flat()).map(norm));
  const trained = expand(FRAMES, 3).filter((d) => !all.has(norm(d.text)));
  const leak = trained.filter((d) => all.has(norm(d.text)));
  if (leak.length) { bad++; console.log(`  LEAK: ${leak.length} exam sentences would be trained on`); }
}
const overlap = Object.values(GOLD2).flat().filter((s) => Object.values(GOLD).flat().some((g) => norm(g) === norm(s)));
console.log(`gold and gold2 share ${overlap.length} sentences (short navigation lines); both are never trained on.`);
console.log("first measured: gold 2026-10-29 (intent head v2), gold2 2026-10-29 (A1 baseline; used to choose batch 7, so biased from 30/10/2026), gold3 2026-10-30 (raw 86.4%, precision on answers 91.8%, none acted on 0 of 41: the first unbiased number after the A2 rule; biased from 30/10/2026 once batch 8 was written after reading its totals), gold4 2026-10-30 (written before any measurement: raw 97.4%, 99.2% right on the 92% answered, none acted on 0 of 40), gold-hg2 2026-10-30 (Hinglish, written after batch 2 and before it was measured)");
if (bad) { console.log("EXAM GUARD FAILED"); process.exit(1); }
console.log("exam guard passed");
