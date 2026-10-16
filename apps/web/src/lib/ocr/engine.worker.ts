/// <reference lib="webworker" />
// The reading itself: PaddleOCR (PP-OCRv6) running on this device through ONNX Runtime, in a worker so the page
// stays usable. Nothing in here makes a request to anywhere but this app's own address.
import "./ort-config";
import { PaddleOcrService } from "ppu-paddle-ocr/web";
import type { Fragment, FromWorker, TierId, ToWorker } from "./protocol";

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

let service: PaddleOcrService | null = null;
let ready: Promise<void> | null = null;
let provider = "wasm";

async function init(tier: TierId, base: string): Promise<void> {
  post({ type: "status", phase: "loading", detail: tier });
  const dir = `${base}/${tier}`;
  // a missing file is the common failure (the install has not fetched the models): say so plainly
  const probe = await fetch(`${dir}/det.ort`, { method: "HEAD" }).catch(() => null);
  if (!probe || !probe.ok) {
    post({
      type: "error",
      code: "models-missing",
      message: "The reading models are not installed on this server.",
    });
    throw new Error("models-missing");
  }
  service = new PaddleOcrService({
    model: {
      detection: `${dir}/det.ort`,
      recognition: `${dir}/rec.ort`,
      charactersDictionary: `${dir}/dict.txt`,
    },
    // the models are already in ONNX Runtime's own format: do not optimise them again
    session: {
      graphOptimizationLevel: "disabled",
      onSessionFallback: () => {
        provider = "wasm";
      },
    },
    // text on bills and receipts is small: keep the detector's resolution generous, and drop only clear noise
    detection: { maxSideLength: "auto" },
    recognition: { minimumConfidence: 0.35, strategy: "per-line", charactersDictionary: [] },
  });
  await service.initialize();
  const gpu = typeof navigator !== "undefined" && "gpu" in navigator;
  provider = gpu ? "webgpu" : "wasm";
  post({ type: "status", phase: "ready", detail: provider });
}

async function read(id: number, image: ImageBitmap): Promise<void> {
  if (!service) throw new Error("not ready");
  const t0 = performance.now();
  post({ type: "status", phase: "reading" });
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(image, 0, 0);
  const res = await service.recognize(canvas as never, { flatten: true, noCache: true });
  const fragments: Fragment[] = res.results
    .filter((r) => r.text.trim() !== "")
    .map((r) => ({
      text: r.text,
      box: { x: r.box.x, y: r.box.y, w: r.box.width, h: r.box.height },
      confidence: r.confidence,
    }));
  post({
    type: "result",
    id,
    fragments,
    width: image.width,
    height: image.height,
    ms: Math.round(performance.now() - t0),
    provider,
  });
  image.close();
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "init") {
    ready = init(m.tier, m.base).catch((err: unknown) => {
      if (!(err instanceof Error && err.message === "models-missing"))
        post({
          type: "error",
          code: "runtime",
          message: err instanceof Error ? err.message : "The reader failed to start",
        });
      throw err;
    });
    ready.catch(() => undefined);
  } else if (m.type === "read") {
    void (ready ?? Promise.reject(new Error("not started")))
      .then(() => read(m.id, m.image))
      .catch((err: unknown) =>
        post({
          type: "error",
          id: m.id,
          code: "runtime",
          message: err instanceof Error ? err.message : "Could not read this image",
        }),
      );
  }
};
