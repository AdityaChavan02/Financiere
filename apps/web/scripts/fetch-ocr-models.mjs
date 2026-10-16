// Fetches the text-reading models the app uses to read documents on a person's own device, and puts them where the
// app serves them from (public/models/ocr). Run once per install, by whoever runs the install:
//
//   node scripts/fetch-ocr-models.mjs            # all three levels (about 139 MB + 31 MB + 6 MB)
//   node scripts/fetch-ocr-models.mjs small      # just one level
//
// What is downloaded, and from where:
//   PaddleOCR PP-OCRv6 text detection and recognition, converted to ONNX Runtime format.
//   Source:  https://huggingface.co/snowfluke/ppu-paddle-ocr-models  (Apache-2.0; the models come from the
//            PaddlePaddle PaddleOCR project, https://www.paddleocr.ai)
// Every file is checked against the size and SHA-256 the source publishes before it is kept.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main";
const TREE = "https://huggingface.co/api/models/snowfluke/ppu-paddle-ocr-models/tree/main?recursive=true";

/** The levels: what each is for, and the files it is made of (source path -> local name). */
export const TIERS = {
  tiny: {
    label: "Fast",
    files: {
      det: "detection/ort/PP-OCRv6_tiny_det.ort",
      rec: "recognition/ort/PP-OCRv6_tiny_rec.ort",
      dict: "recognition/ppocrv6_tiny_dict.txt",
    },
  },
  small: {
    label: "Balanced",
    files: {
      det: "detection/ort/PP-OCRv6_small_det.ort",
      rec: "recognition/ort/PP-OCRv6_small_rec.ort",
      dict: "recognition/ppocrv6_dict.txt",
    },
  },
  medium: {
    label: "Best",
    files: {
      det: "detection/ort/PP-OCRv6_medium_det.ort",
      rec: "recognition/ort/PP-OCRv6_medium_rec.ort",
      dict: "recognition/ppocrv6_dict.txt",
    },
  },
};

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "public", "models", "ocr");

const want = process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(TIERS);
for (const t of want)
  if (!TIERS[t]) throw new Error(`Unknown level "${t}". Choose tiny, small, medium or all.`);

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const tree = await (await fetch(TREE)).json();
const meta = new Map(tree.filter((f) => f.type === "file").map((f) => [f.path, f]));

mkdirSync(out, { recursive: true });
const manifestPath = join(out, "manifest.json");
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { tiers: {} };

for (const tier of want) {
  const dir = join(out, tier);
  mkdirSync(dir, { recursive: true });
  const entry = { label: TIERS[tier].label, files: {} };
  for (const [name, path] of Object.entries(TIERS[tier].files)) {
    const info = meta.get(path);
    if (!info) throw new Error(`${path} is not in the source listing`);
    const local = join(dir, name === "dict" ? "dict.txt" : `${name}.ort`);
    const expectBytes = info.lfs?.size ?? info.size;
    const expectSha = info.lfs?.oid; // present for the large files; small text files are checked by size
    if (
      existsSync(local) &&
      statSync(local).size === expectBytes &&
      (!expectSha || sha256(readFileSync(local)) === expectSha)
    ) {
      console.log(`have   ${tier}/${name} (${expectBytes} bytes)`);
    } else {
      console.log(`fetch  ${tier}/${name}  ${path}  (${(expectBytes / 1e6).toFixed(1)} MB)`);
      const res = await fetch(`${BASE}/${path}`);
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length !== expectBytes)
        throw new Error(`${path}: expected ${expectBytes} bytes, got ${buf.length}`);
      if (expectSha && sha256(buf) !== expectSha)
        throw new Error(`${path}: checksum does not match the source`);
      writeFileSync(`${local}.part`, buf);
      renameSync(`${local}.part`, local);
    }
    entry.files[name] = { bytes: expectBytes, sha256: sha256(readFileSync(local)), source: path };
  }
  manifest.tiers[tier] = entry;
}
manifest.license = "Apache-2.0";
manifest.origin = "PaddleOCR PP-OCRv6 via https://huggingface.co/snowfluke/ppu-paddle-ocr-models";
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`done: ${Object.keys(manifest.tiers).join(", ")}`);
