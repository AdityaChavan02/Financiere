/**
 * The "Speak replies" route (prompt D1). Text goes in, a WAV comes out, both on this computer: nothing is sent anywhere.
 * The text is never logged, and sentences that carry masked or account-like numbers are left out before anything is spoken.
 */
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { KOKORO_RATE, loadKokoro, type Lang, VOICES } from "./kokoro.js";
import { startVoiceThread, type Voice } from "./kokoro-thread.js";
import { wavBytes } from "./wav.js";

const MAX_CHARS = 2000;

/** The part of a reply that may be read aloud: sentences with masked or account-like numbers are left out. */
export function speakable(text: string): string {
  return text
    .split(/(?<=[.!?।])\s+/)
    .filter((s) => !/(x{2,}|\*{2,}|•{2,})/i.test(s) && !/\d{8,}/.test(s))
    .join(" ")
    .trim();
}

const body = z.object({
  text: z.string().max(MAX_CHARS),
  lang: z.enum(["en", "hi"]),
  voice: z.string().max(40).optional(),
});

export function registerSpeaker(app: FastifyInstance, opts: { modelsDir: string; prefix?: string }): void {
  const dir = join(opts.modelsDir, "kokoro");
  const dict = join(opts.modelsDir, "tts-data", "cmudict.dict");
  const isAvailable = () => existsSync(join(dir, "onnx", "model_quantized.onnx")) && existsSync(dict);
  let loading: Promise<Voice> | null = null;
  // half the cores for the voice: it is slow however many it gets, and the rest of the machine must stay quick while it speaks
  const threads = Number(process.env.TTS_THREADS) || Math.max(2, Math.floor(availableParallelism() / 2));
  // The voice runs in its own thread, so a reply that takes seconds to make never holds up another request. If a thread cannot be
  // started here, it runs in this one instead: slower for everyone else while it speaks, but it still works.
  const speaker = () =>
    (loading ??= startVoiceThread(dir, dict, threads).catch(async (err: unknown) => {
      app.log.warn(
        { reason: err instanceof Error ? err.message : String(err) },
        "the voice could not start its own thread",
      );
      const inside = await loadKokoro(dir, dict, { threads });
      return {
        speak: (text: string, lang: Lang, voice: string) => inside.speak(text, lang, voice),
        close: async () => undefined,
      };
    }));
  app.addHook("onClose", async () => {
    if (loading) await (await loading.catch(() => null))?.close();
  });
  // one reply at a time: the model is not safe to run twice at once
  let queue: Promise<unknown> = Promise.resolve();

  app.register(
    async (r) => {
      r.get("/voices", async () => {
        const available = isAvailable();
        return { available, voices: available ? VOICES : { en: [], hi: [] } };
      });

      r.post(
        "/speak",
        { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
        async (request, reply) => {
          if (!isAvailable()) return reply.code(503).send({ error: "voice not installed" });
          const parsed = body.safeParse(request.body);
          if (!parsed.success) return reply.code(400).send({ error: "text and lang are needed" });
          const lang: Lang = parsed.data.lang;
          const voice = parsed.data.voice ?? VOICES[lang][0];
          if (!(VOICES[lang] as readonly string[]).includes(voice))
            return reply.code(400).send({ error: "unknown voice for this language" });
          const text = speakable(parsed.data.text);
          if (!text) return reply.code(204).send();

          const run = queue.then(async () => (await speaker()).speak(text, lang, voice));
          queue = run.catch(() => undefined);
          // a voice that stopped is started again by the next reply
          const pcm = await run.catch((err: unknown) => {
            loading = null;
            throw err;
          });
          return reply
            .header("content-type", "audio/wav")
            .header("cache-control", "no-store")
            .send(wavBytes(pcm, KOKORO_RATE));
        },
      );
    },
    { prefix: opts.prefix ?? "/api/speech" },
  );
}
