/**
 * Short, name-free, number-free sentences that read as sayings. Prints key#index so a choice can be made by index.
 *   node tools/quotes/strict.mjs <cache dir> <sourceKey ...>   (MAX=n caps how many are shown per source)
 */
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SOURCES, gutenbergUrl } from "./texts.mjs";
import { sentences } from "./sentences.mjs";

export function strictList(text) {
  return sentences(text).filter((x) => {
    if (x.length < 45 || x.length > 125) return false;
    if (/[\d\[\]_*]|--|\bchap\b|\bvol\b/i.test(x)) return false;
    if (/^[“"'‘]/.test(x) && !/[”"'’]$/.test(x)) return false; // an opening quote with no end
    const words = x.split(" ");
    const caps = words.slice(1).filter((w) => /^[A-Z]/.test(w) && !/^(I|God|Lord|O)$/.test(w.replace(/[^A-Za-z]/g, ""))).length;
    if (caps > 1) return false;
    return /\b(money|wealth|rich\w*|poor|poverty|debt\w*|thrift|frugal\w*|sav\w+|spend\w*|expens\w*|industr\w*|diligen\w*|patien\w*|time|day|work\w*|labou?r|calm|content\w*|enough|wise|wisdom|fool\w*|prudent|gold|treasure|honest\w*|credit|borrow\w*|buy\w*|price|gain|habit|begin\w*|ready|little|great|small|steady|slow|plain|simple|peace)\b/i.test(x);
  });
}

if (process.argv[1].endsWith("strict.mjs")) {
  const [cache, ...keys] = process.argv.slice(2);
  for (const key of keys) {
    const s = SOURCES.find((x) => x.key === key);
    const file = join(cache, `${s.id}.txt`);
    if (!existsSync(file)) writeFileSync(file, await (await fetch(gutenbergUrl(s.id), { headers: { "User-Agent": "Mozilla/5.0" } })).text());
    const list = strictList(readFileSync(file, "utf8"));
    const cap = Number(process.env.MAX ?? 1e9);
    const step = Math.max(1, Math.floor(list.length / cap));
    console.log(`\n### ${key} (${list.length})`);
    list.forEach((x, i) => i % step === 0 && console.log(`${key}#${i} ${x}`));
  }
}
