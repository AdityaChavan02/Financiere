/**
 * Model packs downloaded at setup (option B, decided by the owner on 30/10/2026). Nothing is downloaded until the person
 * says yes in Settings; every file is checked for its exact size and SHA-256 before it is kept, and written to a
 * temporary name first, so a broken download never looks installed. Files go to the models folder the server is given,
 * which the owner keeps on the large drive.
 */
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface PackFile {
  /** where the file goes, relative to the models folder; no "..", no absolute paths */
  path: string;
  url: string;
  bytes: number;
  sha256: string;
}

export interface Pack {
  id: string;
  title: string;
  purpose: string;
  licence: string;
  /** null when the files are not published anywhere yet; the pack then cannot be installed (the reason says why) */
  files: PackFile[] | null;
  unavailable?: string;
}

export const totalBytes = (p: Pack): number => (p.files ?? []).reduce((n, f) => n + f.bytes, 0);

/** A path is safe when it stays inside the models folder. */
export function safeRelative(p: string): boolean {
  if (!p || p.startsWith("/") || /^[a-zA-Z]:/.test(p)) return false;
  const n = normalize(p).replace(/\\/g, "/");
  return !n.startsWith("../") && n !== ".." && !n.includes("/../");
}

/** Whether every file of a pack is present at its exact size. Cheap: it does not re-hash. */
export function packInstalled(modelsDir: string, pack: Pack): boolean {
  if (!pack.files) return false;
  return pack.files.every((f) => {
    const at = join(modelsDir, f.path);
    return existsSync(at) && statSync(at).size === f.bytes;
  });
}


/**
 * Downloads one pack. `fetchImpl` is injectable so tests can serve the files locally. Throws, and leaves no final file,
 * when a download is the wrong size or hash.
 */
export async function installPack(
  modelsDir: string,
  pack: Pack,
  fetchImpl: typeof fetch = fetch,
  onFile: (path: string) => void = () => {},
): Promise<void> {
  if (!pack.files) throw new Error(pack.unavailable ?? `${pack.title} is not published yet`);
  for (const f of pack.files) if (!safeRelative(f.path)) throw new Error(`unsafe path in pack ${pack.id}: ${f.path}`);
  for (const f of pack.files) {
    const dest = join(modelsDir, f.path);
    // already here and right: keep it (checked by size; a full hash check is done when a file is first written)
    if (existsSync(dest) && statSync(dest).size === f.bytes) continue;
    onFile(f.path);
    mkdirSync(dirname(dest), { recursive: true });
    const partial = `${dest}.partial`;
    const res = await fetchImpl(f.url);
    if (!res.ok || !res.body) throw new Error(`${f.path}: the download answered ${res.status}`);
    const h = createHash("sha256");
    let bytes = 0;
    try {
      await pipeline(
        Readable.fromWeb(res.body as never),
        async function* (src) {
          for await (const chunk of src) {
            bytes += (chunk as Buffer).length;
            h.update(chunk as Buffer);
            yield chunk;
          }
        },
        createWriteStream(partial),
      );
    } catch (e) {
      rmSync(partial, { force: true });
      throw e;
    }
    const got = h.digest("hex");
    if (bytes !== f.bytes || got !== f.sha256) {
      rmSync(partial, { force: true });
      throw new Error(`${f.path}: the file is not the one published (size ${bytes} of ${f.bytes}, hash ${got.slice(0, 12)}...)`);
    }
    renameSync(partial, dest);
  }
}
