/**
 * Talks to the voice's worker thread (kokoro-worker.ts). The main thread only sends the text and receives the samples back;
 * the slow part runs beside it, so nothing else the server does waits for a sentence to be spoken.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Lang } from "./kokoro.js";

export interface Voice {
  speak(text: string, lang: Lang, voice: string): Promise<Float32Array>;
  close(): Promise<unknown>;
}

/** Where the worker's file is: beside this one when running from source, in `tts/` of the built bundle otherwise. */
function workerFile(): URL | null {
  const candidates = ["./kokoro-worker.ts", "./kokoro-worker.js", "./tts/kokoro-worker.js"].map(
    (p) => new URL(p, import.meta.url),
  );
  return candidates.find((u) => existsSync(fileURLToPath(u))) ?? null;
}

/** Starts the worker and resolves when the model is loaded in it, or rejects with why it could not start. */
export function startVoiceThread(dir: string, dict: string, threads: number): Promise<Voice> {
  const file = workerFile();
  if (!file) return Promise.reject(new Error("the voice worker file is not there"));
  return new Promise<Voice>((resolve, reject) => {
    // run from source (development, the tests), the worker file is TypeScript and needs the same loader as the server itself
    const fromSource = file.pathname.endsWith(".ts") && !process.execArgv.join(" ").includes("tsx");
    const worker = new Worker(file, {
      workerData: { dir, dict, threads },
      ...(fromSource ? { execArgv: [...process.execArgv, "--import", "tsx"] } : {}),
    });
    const waiting = new Map<number, { ok: (p: Float32Array) => void; fail: (e: Error) => void }>();
    let next = 0;
    let up = false;
    const endAll = (why: Error) => {
      for (const w of waiting.values()) w.fail(why);
      waiting.clear();
    };
    worker.on("message", (m: { type?: string; error?: string; id?: number; pcm?: Float32Array }) => {
      if (m.type === "ready") {
        up = true;
        resolve({
          speak: (text, lang, voice) =>
            new Promise<Float32Array>((ok, fail) => {
              const id = ++next;
              waiting.set(id, { ok, fail });
              worker.postMessage({ id, text, lang, voice });
            }),
          close: () => worker.terminate(),
        });
      } else if (m.type === "failed") reject(new Error(m.error ?? "the voice could not be loaded"));
      else if (m.id !== undefined) {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        if (m.error) w?.fail(new Error(m.error));
        else if (m.pcm) w?.ok(m.pcm);
      }
    });
    worker.on("error", (err) => {
      if (!up) reject(err);
      endAll(err);
    });
    worker.on("exit", (code) => {
      const why = new Error(`the voice worker stopped (${code})`);
      if (!up) reject(why);
      endAll(why);
    });
    // an idle voice does not keep the server from stopping
    worker.unref();
  });
}
