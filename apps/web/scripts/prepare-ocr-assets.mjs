// Copies the WebAssembly files the on-device reader needs out of node_modules into public/ort, so the app serves
// them itself. Without this the reader would look for them on a public CDN, and a request to a third party is
// exactly what reading documents on the device is meant to avoid.
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const dist = join(root, "node_modules", "onnxruntime-web", "dist");
if (!existsSync(dist)) {
  console.warn("onnxruntime-web is not installed; skipping the reader assets");
  process.exit(0);
}
const out = join(root, "public", "ort");
mkdirSync(out, { recursive: true });
// the plain build and the one with GPU support (jsep); the "asyncify" build is for older GPU paths and is not used
const wanted = readdirSync(dist).filter((f) => /^ort-wasm-simd-threaded(\.jsep)?\.(wasm|mjs)$/.test(f));
for (const f of wanted) cpSync(join(dist, f), join(out, f));
console.log(`reader assets: ${wanted.length} files in public/ort`);

// the PDF reader's own worker, for documents that already carry text
const pdfDist = join(root, "node_modules", "pdfjs-dist", "build");
if (existsSync(join(pdfDist, "pdf.worker.min.mjs"))) {
  const pdfOut = join(root, "public", "pdf");
  mkdirSync(pdfOut, { recursive: true });
  cpSync(join(pdfDist, "pdf.worker.min.mjs"), join(pdfOut, "pdf.worker.min.mjs"));
}
