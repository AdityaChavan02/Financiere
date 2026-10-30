/**
 * Kokoro-82M text-to-speech (Apache-2.0) on onnxruntime-node (prompt D1). Sounds come from our own phonemizers
 * (phonemize-en.ts, phonemize-hi.ts); this file only turns sounds into a 24 kHz waveform.
 *
 * Model folder layout: <dir>/onnx/model_quantized.onnx, <dir>/tokenizer.json, <dir>/voices/<name>.bin (float32 [510][256]).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { phonemizeEnglish, parseDictionary, type Dictionary } from "./phonemize-en.js";
import { phonemizeHindi } from "./phonemize-hi.js";

export const KOKORO_RATE = 24000;
/** The model reads at most this many sound symbols at once; longer text is split into chunks. */
export const MAX_TOKENS = 510;
/** Silence between two sentences, in seconds. */
const PAUSE_S = 0.15;

/**
 * The voices shipped in the model folder, by language; the first of each is the default. The name's first letter is the
 * accent (a American, b British, h Hindi). Order follows the round trip (audit_reports/TTS-KOKORO.md, 30/10/2026):
 * the lowest word and character error first.
 */
export const VOICES = {
  en: ["af_heart", "bf_emma", "af_bella", "am_michael"],
  hi: ["hm_psi", "hm_omega", "hf_alpha", "hf_beta"],
} as const;

export type Lang = keyof typeof VOICES;

type Ort = typeof import("onnxruntime-node");

export interface KokoroOptions {
  /** onnxruntime intra-op threads; the default lets onnxruntime choose. */
  threads?: number;
  /** The model file in <dir>/onnx. The 8-bit file is the default. */
  model?: string;
}

export interface Kokoro {
  /** `text` in `lang` as 24 kHz mono float samples, in the voice named. Sentences are joined with a short pause. */
  speak(text: string, lang: Lang, voice: string, speed?: number): Promise<Float32Array>;
  /** The same speech one sentence (or chunk) at a time, so the first part can play while the rest is made. */
  stream(text: string, lang: Lang, voice: string, speed?: number): AsyncGenerator<Float32Array>;
  /** Sound symbols (as the phonemizers write them) straight to audio. Symbols missing from the model's vocabulary are skipped. */
  synthesise(sounds: string, voice: string, speed?: number): Promise<Float32Array>;
}

export async function loadKokoro(dir: string, dictPath: string, opts: KokoroOptions = {}): Promise<Kokoro> {
  const ort: Ort = await import("onnxruntime-node");
  const session = await ort.InferenceSession.create(join(dir, "onnx", opts.model ?? "model_quantized.onnx"), {
    executionProviders: ["cpu"],
    ...(opts.threads ? { intraOpNumThreads: opts.threads } : {}),
  });
  const vocab: Record<string, number> = JSON.parse(readFileSync(join(dir, "tokenizer.json"), "utf8")).model.vocab;
  const dict: Dictionary = parseDictionary(readFileSync(dictPath, "utf8"));
  const voices = new Map<string, Float32Array>();
  const voice = (name: string): Float32Array => {
    let v = voices.get(name);
    if (!v) {
      const b = readFileSync(join(dir, "voices", `${name}.bin`));
      v = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      voices.set(name, v);
    }
    return v;
  };

  const ids = (sounds: string): number[] => [...sounds].map((c) => vocab[c]).filter((i): i is number => i !== undefined);

  const synthesise = async (sounds: string, voiceName: string, speed = 1): Promise<Float32Array> => {
    const tok = ids(sounds);
    if (!tok.length) return new Float32Array(0);
    if (tok.length > MAX_TOKENS) throw new Error(`chunk of ${tok.length} symbols; split it first`);
    // the style row is chosen by the number of symbols, as the model was trained
    const style = voice(voiceName).slice(tok.length * 256, (tok.length + 1) * 256);
    const out = await session.run({
      input_ids: new ort.Tensor("int64", BigInt64Array.from([0, ...tok, 0].map(BigInt)), [1, tok.length + 2]),
      style: new ort.Tensor("float32", style, [1, 256]),
      speed: new ort.Tensor("float32", Float32Array.from([speed]), [1]),
    });
    return (out[Object.keys(out)[0] as string] as { data: Float32Array }).data;
  };

  const sounds = (text: string, lang: Lang): string => (lang === "hi" ? phonemizeHindi(text, (w) => phonemizeEnglish(w, dict)) : phonemizeEnglish(text, dict));

  /** Splits text into sentences, so each is a unit of speech and the first can play early. */
  const sentences = (text: string): string[] => text.split(/(?<=[.!?;।])\s+/).map((s) => s.trim()).filter(Boolean);

  /** Splits a sound string at spaces into pieces of at most MAX_TOKENS symbols. */
  function* fit(s: string): Generator<string> {
    let cur = "";
    for (const word of s.split(" ").filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (ids(next).length > MAX_TOKENS && cur) {
        yield cur;
        cur = word;
      } else cur = next;
    }
    if (cur) yield cur;
  }

  const checkVoice = (lang: Lang, name: string): void => {
    const hindi = name.startsWith("h");
    if (hindi !== (lang === "hi")) throw new Error(`voice ${name} does not speak ${lang}`);
  };

  async function* stream(text: string, lang: Lang, voiceName: string, speed = 1): AsyncGenerator<Float32Array> {
    checkVoice(lang, voiceName);
    for (const sentence of sentences(text))
      for (const piece of fit(sounds(sentence, lang))) yield await synthesise(piece, voiceName, speed);
  }

  return {
    synthesise,
    stream,
    async speak(text, lang, voiceName, speed = 1) {
      const parts: Float32Array[] = [];
      const gap = new Float32Array(Math.round(KOKORO_RATE * PAUSE_S));
      for await (const part of stream(text, lang, voiceName, speed)) {
        if (parts.length) parts.push(gap);
        parts.push(part);
      }
      const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    },
  };
}
