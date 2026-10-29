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
import { badRequest, HttpError } from "./errors.js";

export const SAMPLE_RATE = 16_000;
/** The longest phrase accepted, in seconds: a request, not a dictation. */
export const MAX_SECONDS = 30;

export interface Recogniser {
  /** Samples in -1..1 at 16 kHz; the words, as the model wrote them. */
  transcribe(samples: Float32Array): string;
  readonly model: string;
  readonly languages: readonly string[];
}

/** Loads the Moonshine English model from `<dir>/moonshine-tiny-en`, or says why it cannot. */
export async function loadMoonshine(modelsDir: string): Promise<Recogniser> {
  const d = join(modelsDir, "moonshine-tiny-en");
  const files = ["preprocess.onnx", "encode.int8.onnx", "uncached_decode.int8.onnx", "cached_decode.int8.onnx", "tokens.txt"];
  for (const f of files) if (!existsSync(join(d, f))) throw new Error(`the speech model is missing ${f}`);
  // the runtime is an optional package (a compiled module): without it speech is simply not offered
  const sherpa = (await import("sherpa-onnx-node")).default as unknown as {
    OfflineRecognizer: new (cfg: unknown) => {
      createStream(): { acceptWaveform(w: { sampleRate: number; samples: Float32Array }): void };
      decode(s: unknown): void;
      getResult(s: unknown): { text: string };
    };
  };
  const rec = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      moonshine: {
        preprocessor: join(d, "preprocess.onnx"),
        encoder: join(d, "encode.int8.onnx"),
        uncachedDecoder: join(d, "uncached_decode.int8.onnx"),
        cachedDecoder: join(d, "cached_decode.int8.onnx"),
      },
      tokens: join(d, "tokens.txt"),
      numThreads: 2,
      provider: "cpu",
      debug: 0,
    },
  });
  return {
    model: "Moonshine tiny (English)",
    languages: ["en"],
    transcribe(samples) {
      const s = rec.createStream();
      s.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
      rec.decode(s);
      return rec.getResult(s).text.trim();
    },
  };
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
  const load = opts.loader ?? loadMoonshine;
  let loading: Promise<Recogniser | null> | null = null;
  // one phrase at a time: the model is not safe to run twice at once
  let queue: Promise<unknown> = Promise.resolve();
  const decode = async (rec: Recogniser, samples: Float32Array) => {
    const run = queue.then(() => rec.transcribe(samples));
    queue = run.catch(() => undefined);
    return (await run).trim();
  };

  // live transcription: a phrase is sent in pieces while it is being spoken, and each time the words so far are read again
  // from the start, so the words on screen are the model's best reading of everything heard up to now. Audio is held in
  // memory only, for as long as the phrase lasts, and a session nobody touches for a minute is dropped.
  interface Live {
    userId: string;
    chunks: Float32Array[];
    total: number;
    decodedAt: number;
    text: string;
    touched: number;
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
    return loading;
  };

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
        if (!(await recogniser())) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
        const id = randomUUID();
        live.set(id, { userId: a.userId, chunks: [], total: 0, decodedAt: 0, text: "", touched: now });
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
        if (s.total - s.decodedAt >= REDECODE_EVERY) {
          const rec = await recogniser();
          if (!rec) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
          s.text = await decode(rec, joinSamples(s.chunks, s.total));
          s.decodedAt = s.total;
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
        const rec = await recogniser();
        if (!rec) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
        return { text: await decode(rec, joinSamples(s.chunks, s.total)), final: true };
      });

      r.post("/transcribe", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request) => {
        requireAuth(request);
        const body = request.body;
        if (!Buffer.isBuffer(body)) throw new HttpError(415, "unsupported_media_type", "Send the phrase as raw 16-bit audio");
        if (body.length < 2 * 1600) throw badRequest("That phrase is too short to hear");
        const rec = await recogniser();
        if (!rec) throw new HttpError(503, "speech_unavailable", "Speech recognition is not installed");
        // only the words go back: the audio is not kept anywhere
        return { text: await decode(rec, pcm16ToFloat(body)) };
      });
    },
    { prefix: opts.prefix ?? "/api/speech" },
  );
}
