/**
 * The page's side of on-device reading: which level of model this device should use, starting the worker, and one
 * call to turn an image into the pieces of text on it. The image never leaves the device; only the worker, served
 * from this app's own address, ever touches it.
 */
import type { Fragment, FromWorker, TierId, ToWorker } from "./protocol";

export const MODEL_BASE = "/models/ocr";

/** What each level is, in the words shown to people. Accuracy figures are PaddleOCR's own published recognition scores. */
export const TIERS: Record<TierId, { label: string; blurb: string; sizeMB: number; score: number }> = {
  tiny: {
    label: "Fast",
    blurb: "Quickest and lightest. Fine for clear, printed receipts.",
    sizeMB: 6.4,
    score: 73.5,
  },
  small: { label: "Balanced", blurb: "Good accuracy on most phones.", sizeMB: 31, score: 81.3 },
  medium: {
    label: "Best",
    blurb: "Highest accuracy. Larger, and slower on older phones.",
    sizeMB: 139,
    score: 83.2,
  },
};

export interface Manifest {
  tiers: Partial<Record<TierId, { label: string; files: Record<string, { bytes: number }> }>>;
}

export async function loadManifest(): Promise<Manifest | null> {
  try {
    const r = await fetch(`${MODEL_BASE}/manifest.json`, { cache: "no-cache" });
    if (!r.ok) return null;
    const m = (await r.json()) as Manifest;
    return m && typeof m === "object" && m.tiers ? m : null;
  } catch {
    return null;
  }
}

const PREF_KEY = "financer.ocr.tier";
export type TierPreference = TierId | "auto";

export function getTierPreference(): TierPreference {
  try {
    const v = localStorage.getItem(PREF_KEY);
    return v === "tiny" || v === "small" || v === "medium" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function setTierPreference(v: TierPreference): void {
  try {
    localStorage.setItem(PREF_KEY, v);
  } catch {
    /* it still works for this visit */
  }
}

interface DeviceHints {
  memoryGB: number;
  cores: number;
  gpu: boolean;
}

let gpuProbe: Promise<boolean> | null = null;

/** Whether this browser can really give us a GPU (not just have the API): the best level is only fast with one. */
export function detectGpu(): Promise<boolean> {
  gpuProbe ??= (async () => {
    try {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
      return !!gpu && !!(await gpu.requestAdapter());
    } catch {
      return false;
    }
  })();
  return gpuProbe;
}

export function deviceHints(): DeviceHints {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown };
  return { memoryGB: nav.deviceMemory ?? 4, cores: nav.hardwareConcurrency ?? 4, gpu: false };
}

/**
 * The best level this device can sensibly run, from what is installed: the most accurate one when it has a GPU
 * path or plenty of memory, else the balanced one, else the fast one.
 */
export function chooseTier(
  installed: TierId[],
  pref: TierPreference,
  hints: DeviceHints = deviceHints(),
): TierId | null {
  if (installed.length === 0) return null;
  if (pref !== "auto" && installed.includes(pref)) return pref;
  const order: TierId[] =
    hints.gpu && hints.memoryGB >= 6
      ? ["medium", "small", "tiny"]
      : hints.memoryGB >= 4 && hints.cores >= 4
        ? ["small", "medium", "tiny"]
        : ["tiny", "small", "medium"];
  // never choose the heaviest level on a device that has no GPU path and little memory
  return order.find((t) => installed.includes(t)) ?? installed[0] ?? null;
}

export interface ReadResult {
  fragments: Fragment[];
  width: number;
  height: number;
  ms: number;
  provider: string;
}

export class ReaderError extends Error {
  constructor(
    readonly code: "models-missing" | "runtime" | "unsupported",
    message: string,
  ) {
    super(message);
  }
}

type Pending = { resolve: (r: ReadResult) => void; reject: (e: Error) => void };

/** One running reader. Create it for a level; it loads the models once and reads as many images as it is given. */
export class OcrEngine {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private failed: ReaderError | null = null;
  provider = "";

  constructor(
    readonly tier: TierId,
    private readonly onStatus: (s: {
      phase: "loading" | "ready" | "reading";
      detail?: string;
    }) => void = () => undefined,
  ) {}

  private start(): Worker {
    if (this.worker) return this.worker;
    if (typeof Worker === "undefined" || typeof WebAssembly === "undefined")
      throw new ReaderError("unsupported", "This browser cannot run the reader.");
    const w = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === "status") {
        if (m.phase === "ready" && m.detail) this.provider = m.detail;
        this.onStatus({ phase: m.phase, ...(m.detail ? { detail: m.detail } : {}) });
      } else if (m.type === "result") {
        this.pending.get(m.id)?.resolve(m);
        this.pending.delete(m.id);
      } else {
        const err = new ReaderError(m.code, m.message);
        if (m.id === undefined) {
          this.failed = err;
          for (const p of this.pending.values()) p.reject(err);
          this.pending.clear();
        } else {
          this.pending.get(m.id)?.reject(err);
          this.pending.delete(m.id);
        }
      }
    };
    w.onerror = () => {
      this.failed = new ReaderError("runtime", "The reader stopped unexpectedly.");
      for (const p of this.pending.values()) p.reject(this.failed);
      this.pending.clear();
    };
    const init: ToWorker = { type: "init", tier: this.tier, base: MODEL_BASE };
    w.postMessage(init);
    this.worker = w;
    return w;
  }

  /** Read one image. The bitmap is handed to the worker and cannot be used again by the caller. */
  read(image: ImageBitmap): Promise<ReadResult> {
    if (this.failed) return Promise.reject(this.failed);
    const w = this.start();
    const id = ++this.seq;
    return new Promise<ReadResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg: ToWorker = { type: "read", id, image };
      w.postMessage(msg, [image]);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

let shared: OcrEngine | null = null;

/** The one engine for the page, replaced when the level changes. */
export function getEngine(tier: TierId, onStatus?: ConstructorParameters<typeof OcrEngine>[1]): OcrEngine {
  if (shared && shared.tier === tier) return shared;
  shared?.dispose();
  shared = new OcrEngine(tier, onStatus);
  return shared;
}
