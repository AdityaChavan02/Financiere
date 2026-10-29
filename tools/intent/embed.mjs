/**
 * Sentence embeddings with multilingual-e5-small (MIT), on this computer through transformers.js (Apache-2.0).
 * Results are cached on disk by text, so a long evaluation is only slow the first time.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

let extractor = null;
export async function embedder(modelsDir, cachePath) {
  // resolved from the api package, which is where the dependency is installed
  const req = createRequire(new URL("../../apps/api/package.json", import.meta.url));
  const { pipeline, env } = await import(pathToFileURL(req.resolve("@huggingface/transformers")).href);
  env.allowRemoteModels = false;
  env.localModelPath = modelsDir.replace(/\\/g, "/").replace(/\/?$/, "/");
  extractor ??= await pipeline("feature-extraction", "Xenova/multilingual-e5-small", { dtype: "q8" });
  const cache = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  let dirty = 0;
  const embed = async (text) => {
    if (cache[text]) return cache[text];
    const out = await extractor(`query: ${text}`, { pooling: "mean", normalize: true });
    const v = Array.from(out.data, (x) => Math.round(x * 1e5) / 1e5);
    cache[text] = v;
    if (++dirty % 500 === 0 && cachePath) writeFileSync(cachePath, JSON.stringify(cache));
    return v;
  };
  embed.flush = () => cachePath && writeFileSync(cachePath, JSON.stringify(cache));
  return embed;
}
export const modelsUrl = (p) => pathToFileURL(p).href;
