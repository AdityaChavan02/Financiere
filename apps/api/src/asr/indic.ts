/**
 * Speech to text for the Indian languages (prompt C1): AI4Bharat's IndicConformer 600M (MIT), run on onnxruntime with no
 * Python. The audio front-end is `features.ts`; the encoder and a CTC decoder are the model's own ONNX files (8-bit when the
 * `.int8.onnx` files are present); this file picks the language's output symbols and collapses the repeats. Nothing leaves the
 * computer and no audio is kept.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { logMelFeatures } from "./features.js";

/** The ids the model answers to: Hindi, Marathi and the other scheduled languages it was trained on. */
export const INDIC_LANGUAGES = ["as", "bn", "brx", "doi", "gu", "hi", "kn", "kok", "ks", "mai", "ml", "mni", "mr", "ne", "or", "pa", "sa", "sat", "sd", "ta", "te", "ur"] as const;
const BLANK = 256;

interface Session {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> | BigInt64Array; dims: readonly number[] }>>;
}

export interface IndicRecogniser {
  /** Words for 16 kHz samples in -1..1, read in the given language. */
  transcribe(samples: Float32Array, lang: string): Promise<string>;
  readonly languages: readonly string[];
  readonly precision: "int8" | "fp32";
}

const pick = (dir: string, name: string): { path: string; precision: "int8" | "fp32" } | null => {
  const q = join(dir, "assets", `${name}.int8.onnx`);
  if (existsSync(q)) return { path: q, precision: "int8" };
  const f = join(dir, "assets", `${name}.onnx`);
  return existsSync(f) ? { path: f, precision: "fp32" } : null;
};

/** The model from `<modelsDir>/<folder>` (the 8-bit copy in `indic-conformer-int8` is preferred when present), or null when its files are not there. */
export async function loadIndic(modelsDir: string, folder?: string): Promise<IndicRecogniser | null> {
  const dir = join(modelsDir, folder ?? (existsSync(join(modelsDir, "indic-conformer-int8", "assets", "encoder.int8.onnx")) ? "indic-conformer-int8" : "indic-conformer"));
  const enc = pick(dir, "encoder");
  const ctc = pick(dir, "ctc_decoder");
  const vocabPath = join(dir, "assets", "vocab.json");
  const maskPath = join(dir, "assets", "language_masks.json");
  if (!enc || !ctc || !existsSync(vocabPath) || !existsSync(maskPath)) return null;
  const ort = (await import("onnxruntime-node")) as unknown as {
    InferenceSession: { create(path: string, opts?: object): Promise<Session> };
    Tensor: new (type: string, data: ArrayLike<number> | BigInt64Array, dims: number[]) => unknown;
  };
  const opts = { executionProviders: ["cpu"], graphOptimizationLevel: "all" };
  const [encoder, decoder] = await Promise.all([ort.InferenceSession.create(enc.path, opts), ort.InferenceSession.create(ctc.path, opts)]);
  const vocab = JSON.parse(readFileSync(vocabPath, "utf8")) as Record<string, string[]>;
  // each language's mask is a true/false flag per output of the shared model: the flagged ones are its letters
  const flags = JSON.parse(readFileSync(maskPath, "utf8")) as Record<string, boolean[]>;
  const masks: Record<string, number[]> = {};
  for (const [l, fl] of Object.entries(flags)) masks[l] = fl.flatMap((on, i) => (on ? [i] : []));
  const languages = INDIC_LANGUAGES.filter((l) => vocab[l] && masks[l]);

  return {
    languages,
    precision: enc.precision,
    async transcribe(samples, lang) {
      const mask = masks[lang];
      const symbols = vocab[lang];
      if (!mask || !symbols) throw new Error(`the speech model does not read ${lang}`);
      const f = logMelFeatures(samples);
      if (!f) return "";
      const out = await encoder.run({
        audio_signal: new ort.Tensor("float32", f.data, [1, 80, f.frames]),
        length: new ort.Tensor("int64", BigInt64Array.from([BigInt(f.frames)]), [1]),
      });
      const enc0 = out.outputs;
      if (!enc0) throw new Error("the speech model gave no output");
      const lp = (await decoder.run({ encoder_output: enc0 })).logprobs;
      if (!lp) throw new Error("the speech model gave no letters");
      const [, steps, width] = lp.dims as [number, number, number];
      const data = lp.data as ArrayLike<number>;
      // this language's symbols only; the best one at each step, repeats collapsed, blanks dropped
      let prev = -1;
      let text = "";
      for (let t = 0; t < steps; t++) {
        let best = 0;
        let bestV = -Infinity;
        for (let j = 0; j < mask.length; j++) {
          const v = data[t * width + (mask[j] as number)] as number;
          if (v > bestV) {
            bestV = v;
            best = j;
          }
        }
        if (best !== prev && best !== BLANK) text += symbols[best] ?? "";
        prev = best;
      }
      return text.replaceAll("▁", " ").replace(/\s+/g, " ").trim();
    },
  };
}
