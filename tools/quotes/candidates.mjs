/**
 * Prints short sentences about money, work, time, patience and calm from each source, so quotes can be chosen from real
 * text. Downloads each text once into the cache folder given as the first argument.
 *   node tools/quotes/candidates.mjs <cache dir> [sourceKey ...]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SOURCES, gutenbergUrl } from "./texts.mjs";
import { sentences } from "./sentences.mjs";

const [cache, ...only] = process.argv.slice(2);
mkdirSync(cache, { recursive: true });
const WANT =
  /\b(money|wealth|rich|riches|poor|poverty|debt|debtor|thrift|frugal\w*|saving|spend\w*|expens\w*|industr\w*|diligen\w*|patien\w*|time|today|tomorrow|day|work|labou?r|calm|content\w*|enough|wise|wisdom|fool\w*|plan|prudent|gold|treasure|honest\w*|credit|borrow\w*|lend\w*|buy\w*|price|gain|loss|begin\w*|habit)\b/i;

for (const s of SOURCES) {
  if (only.length && !only.includes(s.key)) continue;
  const file = join(cache, `${s.id}.txt`);
  if (!existsSync(file)) {
    const r = await fetch(gutenbergUrl(s.id), { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!r.ok) throw new Error(`${s.key}: ${r.status}`);
    writeFileSync(file, await r.text());
  }
  const list = sentences(readFileSync(file, "utf8")).filter((x) => x.length >= 40 && x.length <= 170 && WANT.test(x));
  console.log(`\n### ${s.key} (${list.length})`);
  const cap = Number(process.env.MAX ?? 1e9);
  const step = Math.max(1, Math.floor(list.length / cap));
  list.forEach((x, i) => i % step === 0 && console.log(`${s.key}#${i} ${x}`));
}
