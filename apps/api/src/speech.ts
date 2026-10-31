/**
 * Turning a spoken phrase into text, on this computer. The browser records the phrase after it hears someone speak and
 * sends it here as raw 16 kHz mono samples; a speech model that ships with the app turns it into words and the words go
 * back. Nothing is stored, nothing is logged, and nothing leaves the machine: there is no network call in this file.
 *
 * Switched on only when a model folder is configured and its files are present, so a server without the model simply
 * reports that speech is not installed and the screen offers typing.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "./app.js";
import { INDIC_LANGUAGES, type IndicRecogniser, loadIndic } from "./asr/indic.js";
import { badRequest, HttpError } from "./errors.js";

export const SAMPLE_RATE = 16_000;
/** The longest phrase accepted, in seconds: a request, not a dictation. */
export const MAX_SECONDS = 30;

export interface Recogniser {
  /** Samples in -1..1 at 16 kHz, read in `lang` (English when not given); the words, as the model wrote them. */
  transcribe(samples: Float32Array, lang?: string): string | Promise<string>;
  readonly model: string;
  readonly languages: readonly string[];
}

/** Loads the Moonshine English model (MIT) from `<dir>/moonshine-tiny-onnx`, or says why it cannot. Runs on onnxruntime. */
export async function loadMoonshine(modelsDir: string): Promise<Recogniser> {
  const d = join(modelsDir, "moonshine-tiny-onnx");
  const files = ["config.json", "tokenizer.json", "onnx/encoder_model.onnx", "onnx/decoder_model_merged.onnx"];
  for (const f of files) if (!existsSync(join(d, f))) throw new Error(`the speech model is missing ${f}`);
  // the runtime is a compiled package: without it speech is simply not offered
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowRemoteModels = false; // nothing is fetched: the files are on this machine or speech is off
  env.localModelPath = modelsDir;
  const asr = await pipeline("automatic-speech-recognition", "moonshine-tiny-onnx", { dtype: "fp32", device: "cpu" });
  return {
    model: "Moonshine tiny (English)",
    languages: ["en"],
    async transcribe(samples) {
      const out = (await asr(samples)) as { text: string };
      return out.text.trim();
    },
  };
}

/**
 * What this install can hear: English through Moonshine, and the Indian languages through IndicConformer when its files are
 * present. The big model is only loaded when a phrase in one of its languages arrives, so English users never pay for it.
 */
export async function loadSpeech(modelsDir: string): Promise<Recogniser> {
  let english: Recogniser | null = null;
  try {
    english = await loadMoonshine(modelsDir);
  } catch {
    /* English not installed: the Indian languages may still be */
  }
  const indicFolder = ["indic-conformer-int8", "indic-conformer"].find((d) => existsSync(join(modelsDir, d, "assets", "vocab.json")));
  let indic: Promise<IndicRecogniser | null> | null = null;
  const indicLoaded = () => (indic ??= loadIndic(modelsDir).catch(() => null));
  if (!english && !indicFolder) throw new Error("no speech model is installed");
  return {
    model: english && indicFolder ? "Moonshine (English) and IndicConformer (Indian languages)" : english ? english.model : "IndicConformer",
    languages: [...(english ? ["en"] : []), ...(indicFolder ? INDIC_LANGUAGES : [])],
    async transcribe(samples, lang = "en") {
      if (lang === "en") {
        if (!english) throw new Error("English speech is not installed");
        return english.transcribe(samples, "en");
      }
      const rec = await indicLoaded();
      if (!rec) throw new Error("the Indian-language speech model could not be loaded");
      return rec.transcribe(samples, lang);
    },
  };
}

/** The last `n` samples of a phrase held as chunks. */
export function tailOf(chunks: Float32Array[], n: number): Float32Array {
  const all = joinSamples(chunks, chunks.reduce((t, c) => t + c.length, 0));
  return all.subarray(Math.max(0, all.length - n));
}

/** Nothing spoken in these samples: their level is below a whisper. */
export function isQuiet(samples: Float32Array): boolean {
  let e = 0;
  for (const x of samples) e += x * x;
  return Math.sqrt(e / Math.max(1, samples.length)) < 0.01;
}

/** 16-bit little-endian samples to floats in -1..1. An odd trailing byte is dropped. */
export function pcm16ToFloat(buf: Buffer): Float32Array {
  const n = Math.floor(buf.length / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  return out;
}

function joinSamples(chunks: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export function registerSpeech(
  app: FastifyInstance,
  opts: { modelsDir: string; loader?: (dir: string) => Promise<Recogniser>; prefix?: string },
): void {
  const load = opts.loader ?? loadSpeech;
  let loading: Promise<Recogniser | null> | null = null;
  // one phrase at a time: the model is not safe to run twice at once
  let queue: Promise<unknown> = Promise.resolve();
  const decode = async (rec: Recogniser, samples: Float32Array, lang = "en") => {
    const run = queue.then(() => rec.transcribe(samples, lang));
    queue = run.catch(() => undefined);
    return (await run).trim();
  };

  // live transcription: a phrase is sent in pieces while it is being spoken, and each time the words so far are read again
  // from the start, so the words on screen are the model's best reading of everything heard up to now. Audio is held in
  // memory only, for as long as the phrase lasts, and a session nobody touches for a minute is dropped.
  interface Live {
    userId: string;
    /** The language this phrase is spoken in. */
    lang: string;
    chunks: Float32Array[];
    total: number;
    decodedAt: number;
    text: string;
    touched: number;
    /** The reading in flight, if any: at most one per phrase, so audio arriving meanwhile never queues another. */
    pending: Promise<void> | null;
  }
  const live = new Map<string, Live>();
  const MAX_LIVE_PER_PERSON = 3;
  const IDLE_MS = 60_000;
  const REDECODE_EVERY = SAMPLE_RATE * 0.4; // new audio needed before the words are read again

  const recogniser = () => {
    loading ??= opts.modelsDir
      ? load(opts.modelsDir).catch((err) => {
          app.log.warn({ reason: (err as Error).message }, "speech is not available");
          return null;
        })
      : Promise.resolve(null);
    const pending = loading;
    // a "not installed" answer is not kept: the files may be downloaded a minute later, and speech then starts without a restart
    void pending.then((rec) => {
      if (!rec && loading === pending) loading = null;
    });
    return pending;
  };

  // load the model shortly after the app is up, so the first phrase is not the one that pays for it
  app.addHook("onReady", async () => {
    if (process.env.NODE_ENV === "test") return;
    setTimeout(() => {
      void recogniser().then((rec) => rec?.transcribe(new Float32Array(SAMPLE_RATE)));
    }, 3000).unref();
  });

  app.register(
    async (r) => {
      // raw audio bodies are accepted here and nowhere else
      r.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: SAMPLE_RATE * 2 * MAX_SECONDS + 4 }, (_req, body, done) =>
        done(null, body),
      );

      r.get("/status", async (request) => {
        requireAuth(request);
        const rec = await recogniser();
        return rec ? { available: true, model: rec.model, languages: rec.languages } : { available: false, model: "", languages: [] };
      });

      r.post("/stream", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
        const a = requireAuth(request);
        const now = Date.now();
        for (const [k, v] of live) if (now - v.touched > IDLE_MS) live.delete(k);
        if ([...live.values()].filter((v) => v.userId === a.userId).length >= MAX_LIVE_PER_PERSON)
          throw new HttpError(429, "too_many_phrases", "Finish the phrase you are speaking first");
        const rec = await recogniser();
        if (!rec) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
        const lang = String((request.query as { lang?: string }).lang ?? "en");
        if (!rec.languages.includes(lang)) throw badRequest("That language is not available for speech here");
        const id = randomUUID();
        live.set(id, { userId: a.userId, lang, chunks: [], total: 0, decodedAt: 0, text: "", touched: now, pending: null });
        return reply.status(201).send({ id });
      });

      // the next piece of the phrase; the reply holds the words so far
      r.post<{ Params: { id: string } }>("/stream/:id/chunk", { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (request) => {
        const a = requireAuth(request);
        const s = live.get(request.params.id);
        if (!s || s.userId !== a.userId) throw new HttpError(404, "not_found", "That phrase is no longer being heard");
        const body = request.body;
        if (!Buffer.isBuffer(body)) throw new HttpError(415, "unsupported_media_type", "Send audio as raw 16-bit samples");
        const piece = pcm16ToFloat(body);
        if (s.total + piece.length > SAMPLE_RATE * MAX_SECONDS) throw new HttpError(413, "too_long", "That phrase is too long");
        s.chunks.push(piece);
        s.total += piece.length;
        s.touched = Date.now();
        // read again when there is enough new audio and no reading is already in flight; a chunk that arrives during one
        // gets the words so far straight away instead of waiting in line behind it
        if (!s.pending && s.total - s.decodedAt >= REDECODE_EVERY) {
          const rec = await recogniser();
          if (!rec) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
          const upTo = s.total;
          const samples = joinSamples(s.chunks, upTo);
          s.pending = decode(rec, samples, s.lang)
            .then((t) => {
              s.text = t;
              s.decodedAt = upTo;
            })
            .finally(() => {
              s.pending = null;
            });
          await s.pending;
        }
        return { text: s.text, final: false };
      });

      // the phrase is finished: the whole of it is read once more, and the session ends
      r.post<{ Params: { id: string } }>("/stream/:id/end", async (request) => {
        const a = requireAuth(request);
        const s = live.get(request.params.id);
        if (!s || s.userId !== a.userId) throw new HttpError(404, "not_found", "That phrase is no longer being heard");
        live.delete(request.params.id);
        if (s.total < 1600) return { text: "", final: true };
        // a reading already in flight finishes first: cheaper than a second one beside it
        await s.pending?.catch(() => undefined);
        // the last reading already covered everything but a short tail of silence (after the last word): same words, no second reading
        if (s.decodedAt > 0 && s.total - s.decodedAt <= SAMPLE_RATE * 0.25 && isQuiet(tailOf(s.chunks, s.total - s.decodedAt))) return { text: s.text, final: true };
        const rec = await recogniser();
        if (!rec) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
        return { text: await decode(rec, joinSamples(s.chunks, s.total), s.lang), final: true };
      });

      r.post("/transcribe", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request) => {
        requireAuth(request);
        const body = request.body;
        if (!Buffer.isBuffer(body)) throw new HttpError(415, "unsupported_media_type", "Send the phrase as raw 16-bit audio");
        if (body.length < 2 * 1600) throw badRequest("That phrase is too short to hear");
        const rec = await recogniser();
        if (!rec) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
        // only the words go back: the audio is not kept anywhere
        return { text: await decode(rec, pcm16ToFloat(body), String((request.query as { lang?: string }).lang ?? "en")) };
      });
    },
    { prefix: opts.prefix ?? "/api/speech" },
  );
}
