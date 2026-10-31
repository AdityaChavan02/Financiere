/**
 * Puts machine-translated screen text (from tools/intent/translate.py on a masked input) into the locale files.
 *   node tools/i18n-merge-translated.mjs <out dir with <code>.json> <code,code,...>
 * The input hides each {placeholder} as a number the model leaves alone; here the numbers become the placeholders again. A
 * translation that lost or changed one is left out (the English shows instead) and counted. Nothing already translated is
 * overwritten. The result is marked draft by REVIEWED_LANGUAGES until a native speaker signs it off.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, codes] = process.argv.slice(2);
if (!dir || !codes) throw new Error("usage: node tools/i18n-merge-translated.mjs <dir> <code,code>");
const libDir = new URL("../apps/web/src/lib/", import.meta.url);
const source = new Set(JSON.parse(readFileSync(new URL("i18n-source.json", libDir), "utf8")));
const holes = (s) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(",");

for (const code of codes.split(",")) {
  const path = join(dir, `${code}.json`);
  if (!existsSync(path)) {
    console.log(`${code}: no translation file`);
    continue;
  }
  const file = new URL(`locales-data/${code}.json`, libDir);
  const current = JSON.parse(readFileSync(file, "utf8"));
  let added = 0;
  let lost = 0;
  for (const row of JSON.parse(readFileSync(path, "utf8"))) {
    const { en, map } = JSON.parse(row.intent);
    if (!source.has(en) || en in current) continue;
    let t = row.text;
    for (const [hole, num] of Object.entries(map)) t = t.split(num).join(hole);
    if (holes(t) !== holes(en) || /\b9\d{4}\b/.test(t)) {
      lost++;
      continue;
    }
    current[en] = t;
    added++;
  }
  const sorted = Object.fromEntries(Object.keys(current).sort().map((k) => [k, current[k]]));
  writeFileSync(file, `${JSON.stringify(sorted, null, 1)}\n`);
  const missing = [...source].filter((k) => !(k in sorted)).length;
  console.log(`${code}: added ${added}, ${lost} left in English (placeholder lost), ${missing} still missing`);
}
