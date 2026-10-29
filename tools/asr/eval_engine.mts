/**
 * Word and character error rates of the SHIPPED engine path (TypeScript front-end + onnxruntime + CTC in TypeScript) on FLEURS
 * test speech (CC-BY 4.0), per language. Prompt C1/C4.
 *
 *   cd apps/api && npx tsx ../../tools/asr/eval_engine.mts <models dir> <fleurs tsv> <audio folder> <lang> [max utterances]
 *
 * Normalisation matches tools/asr/eval_indic.py so the two can be compared number for number.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadIndic } from "../../apps/api/src/asr/indic.ts";
import { readWav } from "../../apps/api/src/asr/wav.ts";

const [models, tsv, audio, lang, limitArg] = process.argv.slice(2);
if (!models || !tsv || !audio || !lang) throw new Error("usage: eval_engine.ts <models> <tsv> <audio folder> <lang> [n]");
const limit = Number(limitArg ?? 100);

function wav16k(path: string): Float32Array {
  const { samples, rate } = readWav(readFileSync(path));
  if (rate !== 16000) throw new Error(`expected 16 kHz, got ${rate} Hz`);
  return samples;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

function edits<T>(a: T[], b: T[]): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0] as number;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j] as number;
      d[j] = Math.min((d[j] as number) + 1, (d[j - 1] as number) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length] as number;
}

function find(root: string, name: string): string | null {
  for (const e of readdirSync(root)) {
    const p = join(root, e);
    if (statSync(p).isDirectory()) {
      const f = find(p, name);
      if (f) return f;
    } else if (e === name) return p;
  }
  return null;
}

const rec = await loadIndic(models, process.env.INDIC_DIR); // INDIC_DIR=indic-conformer (full precision) or indic-conformer-int8
if (!rec) throw new Error("the speech model files are not in " + models);
const rows = readFileSync(tsv, "utf8").split("\n").filter(Boolean).slice(0, limit).map((l) => l.split("\t"));
let we = 0, wn = 0, ce = 0, cn = 0, done = 0;
const t0 = performance.now();
for (const r of rows) {
  const path = find(audio, r[1] as string);
  if (!path || !existsSync(path)) continue;
  const ref = norm(r[3] as string);
  const hyp = norm(await rec.transcribe(wav16k(path), lang));
  we += edits(ref.split(" "), hyp.split(" "));
  wn += ref.split(" ").length;
  const rc = [...ref.replaceAll(" ", "")];
  ce += edits(rc, [...hyp.replaceAll(" ", "")]);
  cn += rc.length;
  done++;
}
console.log(JSON.stringify({ lang, precision: rec.precision, utterances: done, WER: +((100 * we) / Math.max(1, wn)).toFixed(1), CER: +((100 * ce) / Math.max(1, cn)).toFixed(1), seconds_per_utt: +((performance.now() - t0) / 1000 / Math.max(1, done)).toFixed(2) }));
