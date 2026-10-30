/**
 * From a file (a photo, a screenshot, a PDF) to the words on it. Photos go through the on-device reader; a PDF that
 * already carries text is read exactly, without OCR, and a scanned PDF is drawn page by page and read like a photo.
 */
import { assembleLines, type OcrDocument, type OcrFragment } from "@financer/core";
import type { OcrEngine, ReadResult } from "./engine";

const MAX_SIDE = 2600;
export const MAX_PAGES = 8;

export interface ReadProgress {
  page: number;
  pages: number;
  note: string;
}

export interface ReadOutcome {
  doc: OcrDocument;
  /** how many pages were read, and by what */
  pages: number;
  /** pages the file has, which can be more than were read (the cap is MAX_PAGES per PDF) */
  totalPages: number;
  method: "pdf-text" | "reader" | "mixed";
  ms: number;
  provider: string;
  /** a photo turned to read it upright, in degrees */
  rotated: number;
}

/** Decode a photo with its camera rotation applied, scaled so a very large photo does not exhaust memory. */
async function decode(file: Blob): Promise<ImageBitmap> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const big = Math.max(bmp.width, bmp.height);
  if (big <= MAX_SIDE) return bmp;
  const k = MAX_SIDE / big;
  const out = await createImageBitmap(bmp, {
    resizeWidth: Math.round(bmp.width * k),
    resizeHeight: Math.round(bmp.height * k),
    resizeQuality: "high",
  });
  bmp.close();
  return out;
}

async function rotated(bmp: ImageBitmap, deg: 90 | 180 | 270): Promise<ImageBitmap> {
  const swap = deg !== 180;
  const c = new OffscreenCanvas(swap ? bmp.height : bmp.width, swap ? bmp.width : bmp.height);
  const ctx = c.getContext("2d");
  if (!ctx) return bmp;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  return c.transferToImageBitmap();
}

const toFragments = (r: ReadResult): OcrFragment[] =>
  r.fragments.map((f) => ({ text: f.text, box: f.box, confidence: f.confidence }));

/** How good a reading looks: confident and with plenty of lines beats confident and nearly empty. */
const quality = (d: OcrDocument) => d.avgConfidence * Math.log(1 + d.lines.length);

/** Read one image; if it comes back thin or unsure, try it turned, because phone photos are often sideways. */
async function readImage(
  engine: OcrEngine,
  file: Blob,
): Promise<{ doc: OcrDocument; ms: number; provider: string; rotated: number }> {
  const bmp = await decode(file);
  // keep a copy to turn: the engine takes the bitmap it is given
  const spare = await createImageBitmap(bmp);
  const first = await engine.read(bmp);
  let best = { doc: assembleLines(toFragments(first), first.width, first.height), rot: 0 };
  let ms = first.ms;
  let provider = first.provider;
  if (best.doc.avgConfidence < 0.7 || best.doc.lines.length < 4) {
    for (const deg of [90, 270, 180] as const) {
      const turned = await rotated(spare, deg);
      const r = await engine.read(turned);
      ms += r.ms;
      provider = r.provider;
      const d = assembleLines(toFragments(r), r.width, r.height);
      if (quality(d) > quality(best.doc) * 1.15) best = { doc: d, rot: deg };
      // a clear reading is good enough; stop turning
      if (best.doc.avgConfidence >= 0.8 && best.doc.lines.length >= 4) break;
    }
  }
  spare.close();
  return { doc: best.doc, ms, provider, rotated: best.rot };
}

async function pdfPages(
  file: Blob,
  engine: OcrEngine | null,
  onProgress: (p: ReadProgress) => void,
): Promise<ReadOutcome> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf/pdf.worker.min.mjs";
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = Math.min(pdf.numPages, MAX_PAGES);
  const lines: OcrDocument["lines"] = [];
  let usedReader = false;
  let usedText = false;
  let ms = 0;
  let provider = "";
  for (let n = 1; n <= pages; n++) {
    onProgress({ page: n, pages, note: "Opening the page" });
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    const text = await page.getTextContent();
    const frags: OcrFragment[] = [];
    for (const it of text.items) {
      if (!("str" in it) || it.str.trim() === "") continue;
      const [a, , , d, e, f] = it.transform as number[];
      const h = Math.abs(d ?? it.height ?? 10) || 10;
      frags.push({
        text: it.str,
        box: {
          x: e ?? 0,
          y: viewport.height - (f ?? 0) - h,
          w: it.width ?? Math.abs(a ?? 8) * it.str.length,
          h,
        },
        confidence: 1,
      });
    }
    const chars = frags.reduce((s, x) => s + x.text.length, 0);
    let pageDoc: OcrDocument;
    if (chars >= 60) {
      usedText = true;
      pageDoc = assembleLines(frags, viewport.width, viewport.height);
    } else if (engine) {
      // a scanned page: draw it large enough to read, then read it like a photo
      onProgress({ page: n, pages, note: "Reading the page" });
      const vp = page.getViewport({ scale: 2.4 });
      const canvas = new OffscreenCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      await page.render({
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport: vp,
        canvas: canvas as unknown as HTMLCanvasElement,
      }).promise;
      const blob = await canvas.convertToBlob({ type: "image/png" });
      const r = await readImage(engine, blob);
      usedReader = true;
      ms += r.ms;
      provider = r.provider;
      pageDoc = r.doc;
    } else continue;
    for (const l of pageDoc.lines) lines.push({ ...l, index: lines.length });
  }
  const doc: OcrDocument = {
    width: 0,
    height: 0,
    lines,
    text: lines.map((l) => l.text).join("\n"),
    avgConfidence: lines.length ? lines.reduce((s, l) => s + l.confidence, 0) / lines.length : 0,
  };
  return {
    doc,
    pages,
    totalPages: pdf.numPages,
    method: usedReader && usedText ? "mixed" : usedReader ? "reader" : "pdf-text",
    ms,
    provider,
    rotated: 0,
  };
}

/** One or more files (the pages of one document) to one document of text. */
export async function readFiles(
  files: File[],
  engine: OcrEngine | null,
  onProgress: (p: ReadProgress) => void = () => undefined,
): Promise<ReadOutcome> {
  const all: OcrDocument["lines"] = [];
  let ms = 0;
  let provider = "";
  let rotated = 0;
  let pages = 0;
  let totalPages = 0;
  let usedReader = false;
  let usedText = false;
  let total = files.length;
  let done = 0;
  for (const f of files) {
    if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
      const r = await pdfPages(f, engine, (p) =>
        onProgress({ page: done + p.page, pages: Math.max(total, done + p.pages), note: p.note }),
      );
      for (const l of r.doc.lines) all.push({ ...l, index: all.length });
      pages += r.pages;
      totalPages += r.totalPages;
      ms += r.ms;
      provider = r.provider || provider;
      if (r.method !== "pdf-text") usedReader = true;
      if (r.method !== "reader") usedText = true;
      done += r.pages;
      total = Math.max(total, done);
      continue;
    }
    if (!engine) throw new Error("A reader is needed to read a photo.");
    onProgress({ page: done + 1, pages: total, note: "Reading the photo" });
    const r = await readImage(engine, f);
    for (const l of r.doc.lines) all.push({ ...l, index: all.length });
    ms += r.ms;
    provider = r.provider;
    rotated = r.rotated || rotated;
    usedReader = true;
    pages += 1;
    totalPages += 1;
    done += 1;
  }
  const doc: OcrDocument = {
    width: 0,
    height: 0,
    lines: all,
    text: all.map((l) => l.text).join("\n"),
    avgConfidence: all.length ? all.reduce((s, l) => s + l.confidence, 0) / all.length : 0,
  };
  return {
    doc,
    pages,
    totalPages,
    method: usedReader && usedText ? "mixed" : usedReader ? "reader" : "pdf-text",
    ms,
    provider,
    rotated,
  };
}
