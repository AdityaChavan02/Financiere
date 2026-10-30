/**
 * Round trip for the vits_rasa_13 voices (prompt D2): speak Marathi sentences with the exported model, listen with the
 * shipped speech engine (IndicConformer, Marathi), and score words and characters against what was meant. Same scorer
 * as tools/asr/tts_roundtrip.mts (digits spelt out, punctuation and nukta removed, case folded).
 *
 *   npx tsx tools/asr/vits_roundtrip.mts <models dir> [speaker ids, comma separated]
 *
 * The tokenizer is copied from tokenization_vits.py: lower-case the text, keep only characters in the vocabulary,
 * and put a blank (0) before, between and after the ids.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { loadSpeech } from "../../apps/api/src/speech.ts";
import { wavBytes } from "../../apps/api/src/tts/wav.ts";

// onnxruntime-node is a dependency of apps/api, so it is loaded from there
const ort: typeof import("onnxruntime-node") = createRequire(join(import.meta.dirname, "..", "..", "apps", "api", "package.json"))("onnxruntime-node");

const models = process.argv[2] as string;
const speakers = (process.argv[3] ?? "12,13").split(",").map(Number); // MAR_F 12, MAR_M 13 in the model card
const RATE = 24000;

const SENTENCES = [
  "आज तुमच्या खात्यात दोन हजार रुपये जमा झाले.",
  "किराणा सामानासाठी काल सातशे वीस रुपये खर्च झाले.",
  "पुढच्या सोमवारी वीज बिल भरायचे आहे.",
  "तुम्हाला या महिन्याचा अहवाल पाहायचा आहे का?",
  "माझी बचत आता पन्नास हजार रुपयांपेक्षा जास्त आहे.",
  "कृपया प्रवासाचा खर्च वेगळ्या वर्गात टाका.",
  "पेट्रोलचे बिल वीसशे रुपये झाले.",
  "नाही, तो व्यवहार मी केलेला नाही.",
  "घरभाडे दहा तारखेला देय आहे.",
  "तुमचे शिल्लक पैसे आता पाच हजार आठशे रुपये आहेत.",
  "मी सकाळी दूध आणि ब्रेडसाठी पंचेचाळीस रुपये दिले.",
  "आजचा दिवस छान गेला, धन्यवाद.",
];

// ---- scorer (same rules as tts_roundtrip.mts)
const DIGITS = /\d[\d,]*/g;
function spellDigits(t: string): string {
  // Marathi number words for the digits the listener may write; the sentences above use words, so this is a fallback
  return t.replace(DIGITS, (n) => n.replace(/,/g, ""));
}
function normalise(text: string): string {
  return spellDigits(text.normalize("NFC")).replace(/़/g, "").replace(/[\p{P}\p{S}]/gu, " ").toLowerCase().replace(/\s+/g, " ").trim();
}
function edits<T>(a: T[], b: T[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] as number;
}

// ---- tokenizer (tokenization_vits.py)
const vocab: Record<string, number> = JSON.parse(readFileSync(join(models, "vits_rasa_13", "vocab.json"), "utf8"));
function encode(text: string): number[] {
  const kept = [...text.toLowerCase()].filter((c) => c in vocab).join("").trim();
  const ids = [...kept].map((c) => vocab[c] as number);
  const out = new Array<number>(ids.length * 2 + 1).fill(0);
  ids.forEach((id, i) => (out[2 * i + 1] = id));
  return out;
}

/** Linear resampling from 24 kHz to 16 kHz for the listener. */
function to16k(x: Float32Array): Float32Array {
  const n = Math.floor((x.length * 16000) / RATE);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i * RATE) / 16000;
    const a = Math.floor(p);
    const f = p - a;
    y[i] = (x[a] ?? 0) * (1 - f) + (x[a + 1] ?? 0) * f;
  }
  return y;
}

const session = await ort.InferenceSession.create(join(models, "vits_rasa_13", "onnx", "vits_rasa_13.onnx"), { executionProviders: ["cpu"] });
const ear = await loadSpeech(models);
const outDir = join(models, "vits-roundtrip");
mkdirSync(outDir, { recursive: true });

for (const speaker of speakers) {
  let wErr = 0, wTot = 0, cErr = 0, cTot = 0, synthMs = 0, audioS = 0;
  const rows: string[] = [];
  for (const [i, text] of SENTENCES.entries()) {
    const ids = encode(text);
    const t0 = Date.now();
    const out = await session.run({
      input_ids: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
      speaker_id: new ort.Tensor("int64", BigInt64Array.from([BigInt(speaker)]), [1]),
      emotion_id: new ort.Tensor("int64", BigInt64Array.from([0n]), [1]),
    });
    synthMs += Date.now() - t0;
    const pcm = (out.waveform as ort.Tensor).data as Float32Array;
    audioS += pcm.length / RATE;
    writeFileSync(join(outDir, `mr-${speaker}-${i}.wav`), wavBytes(pcm, RATE));
    const heard = normalise(await ear.transcribe(to16k(pcm), "mr"));
    const said = normalise(text);
    const sw = said.split(" ");
    const we = edits(sw, heard.split(" "));
    const ce = edits([...said.replace(/ /g, "")], [...heard.replace(/ /g, "")]);
    wErr += we;
    wTot += sw.length;
    cErr += ce;
    cTot += said.replace(/ /g, "").length;
    rows.push(`  ${i}: WER ${((100 * we) / sw.length).toFixed(0)}%  said "${text}"  heard "${heard}"`);
  }
  console.log(rows.join("\n"));
  console.log(
    JSON.stringify({
      lang: "mr",
      speaker,
      sentences: SENTENCES.length,
      WER: +((100 * wErr) / wTot).toFixed(1),
      CER: +((100 * cErr) / cTot).toFixed(1),
      audio_s: +audioS.toFixed(1),
      synth_s_per_sentence: +(synthMs / 1000 / SENTENCES.length).toFixed(2),
      real_time_factor: +(synthMs / 1000 / audioS).toFixed(2),
    }),
  );
}
