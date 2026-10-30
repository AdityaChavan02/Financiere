/**
 * Round-trip check for text-to-speech (prompt D1): speak each sentence with Kokoro, listen to it with the speech engine,
 * and score the words and characters heard against the sentence that was meant. A voice that cannot be understood back
 * is not shipped. The listener's own error is the floor: compare with the speech engine's WER on real speech (C1).
 *
 *   npx tsx tools/asr/tts_roundtrip.mts <models dir> [en|hi|all] [voice]
 *
 * Writes WAVs to <models dir>/tts-roundtrip/ (outside git) and prints one JSON line per language.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadKokoro, KOKORO_RATE, VOICES } from "../../apps/api/src/tts/kokoro.ts";
import { numberToWords } from "../../apps/api/src/tts/phonemize-en.ts";
import { numberToHindi } from "../../apps/api/src/tts/phonemize-hi.ts";
import { loadSpeech } from "../../apps/api/src/speech.ts";
import { wavBytes } from "../../apps/api/src/tts/wav.ts";

const models = process.argv[2] as string;
const which = process.argv[3] ?? "all";
const voiceArg = process.argv[4];

// Sentences are written so that no digits are needed: the listener writes words, and numbers in words are what people hear.
const SENTENCES: Record<"en" | "hi", string[]> = {
  en: [
    "You spent four hundred and fifty rupees on groceries today.",
    "Your salary was credited on the first of the month.",
    "Do you want me to add a budget for travel?",
    "Show me my upcoming bills.",
    "You saved one thousand five hundred rupees this month.",
    "The electricity bill is two thousand rupees and is due next week.",
    "Please choose your account.",
    "What was my total income last month?",
    "Add seventy five rupees for coffee.",
    "Hello, welcome back.",
    "Your savings goal is not yet complete.",
    "Would you like to hear the summary?",
  ],
  hi: [
    "आज आपने किराने पर चार सौ पचास रुपये खर्च किए।",
    "आपकी तनख्वाह पहली तारीख को आई।",
    "क्या आप अगले महीने का बजट बनाना चाहते हैं?",
    "मेरे आने वाले बिल दिखाओ।",
    "आपने इस महीने पंद्रह सौ रुपये बचाए हैं।",
    "बिजली का बिल दो हज़ार रुपये है और अगले हफ़्ते देना है।",
    "कृपया अपना खाता चुनें।",
    "पिछले महीने की कुल आय कितनी थी?",
    "कॉफ़ी के लिए पचहत्तर रुपये जोड़ें।",
    "नमस्ते, आपका स्वागत है।",
    "आपकी बचत का लक्ष्य अभी पूरा नहीं हुआ है।",
    "क्या आप सारांश सुनना चाहेंगे?",
  ],
};

/**
 * Words and characters compared after removing punctuation, nukta and case, so that only spoken content counts.
 * The listener writes digits for numbers ("450", "1st"); they are spelt out so that a number said in words is not
 * scored as wrong. Sentences avoid numbers that can be written two ways ("fifteen hundred" or "1500"), so no answer is
 * marked wrong for a legal spelling.
 */
function normalise(text: string, lang: "en" | "hi"): string {
  const spelled = text
    .normalize("NFC")
    .replace(/\b1st\b/gi, "first")
    .replace(/\d[\d,]*/g, (n) => {
      const v = Number(n.replace(/,/g, ""));
      return lang === "en" ? numberToWords(v) : numberToHindi(v);
    });
  return spelled
    .replace(/़/g, "")
    .replace(/[\p{P}\p{S}]/gu, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function edits<T>(a: T[], b: T[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length] as number;
}

/** Linear resampling from the 24 kHz Kokoro output to the 16 kHz the listener expects. */
function to16k(x: Float32Array): Float32Array {
  const n = Math.floor((x.length * 16000) / KOKORO_RATE);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i * KOKORO_RATE) / 16000;
    const a = Math.floor(p);
    const f = p - a;
    y[i] = (x[a] ?? 0) * (1 - f) + (x[a + 1] ?? 0) * f;
  }
  return y;
}

// KOKORO_MODEL picks the model file in <models>/kokoro/onnx (default: the 8-bit file)
const k = await loadKokoro(join(models, "kokoro"), join(models, "tts-data", "cmudict.dict"), { model: process.env.KOKORO_MODEL });
const ear = await loadSpeech(models);
const outDir = join(models, "tts-roundtrip");
mkdirSync(outDir, { recursive: true });

for (const lang of (which === "all" ? ["en", "hi"] : [which]) as ("en" | "hi")[]) {
  const voice = voiceArg ?? VOICES[lang][0];
  let wErr = 0, wTot = 0, cErr = 0, cTot = 0, synthMs = 0, audioS = 0;
  const rows: string[] = [];
  for (const [i, text] of SENTENCES[lang].entries()) {
    const t0 = Date.now();
    const pcm = await k.speak(text, lang, voice);
    synthMs += Date.now() - t0;
    audioS += pcm.length / KOKORO_RATE;
    writeFileSync(join(outDir, `${lang}-${voice}-${i}.wav`), wavBytes(pcm, KOKORO_RATE));
    const heard = normalise(await ear.transcribe(to16k(pcm), lang), lang);
    const said = normalise(text, lang);
    const we = edits(said.split(" "), heard.split(" "));
    const ce = edits([...said.replace(/ /g, "")], [...heard.replace(/ /g, "")]);
    wErr += we;
    wTot += said.split(" ").length;
    cErr += ce;
    cTot += said.replace(/ /g, "").length;
    rows.push(`  ${i}: WER ${((100 * we) / said.split(" ").length).toFixed(0)}%  said "${text}"  heard "${heard}"`);
  }
  console.log(rows.join("\n"));
  console.log(
    JSON.stringify({
      lang,
      voice,
      sentences: SENTENCES[lang].length,
      WER: +((100 * wErr) / wTot).toFixed(1),
      CER: +((100 * cErr) / cTot).toFixed(1),
      audio_s: +audioS.toFixed(1),
      synth_s_per_sentence: +(synthMs / 1000 / SENTENCES[lang].length).toFixed(2),
      real_time_factor: +(synthMs / 1000 / audioS).toFixed(2),
    }),
  );
}
