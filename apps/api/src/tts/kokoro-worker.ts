/**
 * The voice's own thread. Speech is made here so the rest of the app (every other request) is never held up while a
 * sentence is being worked out: on a computer without a graphics card one sentence takes seconds.
 *
 * It loads the model once, tells the main thread when it is ready, then makes one reply at a time on request.
 */
import { parentPort, workerData } from "node:worker_threads";
import { type Kokoro, type Lang, loadKokoro } from "./kokoro.js";

interface Start {
  dir: string;
  dict: string;
  threads: number;
}

const port = parentPort;
if (!port) throw new Error("this file runs as a worker thread");
const { dir, dict, threads } = workerData as Start;

let kokoro: Kokoro;
try {
  kokoro = await loadKokoro(dir, dict, { threads });
  port.postMessage({ type: "ready" });
} catch (err) {
  port.postMessage({ type: "failed", error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
}

port.on("message", async (m: { id: number; text: string; lang: Lang; voice: string }) => {
  try {
    const pcm = await kokoro.speak(m.text, m.lang, m.voice);
    // the samples are handed over, not copied
    port.postMessage({ id: m.id, pcm }, [pcm.buffer as ArrayBuffer]);
  } catch (err) {
    port.postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) });
  }
});
