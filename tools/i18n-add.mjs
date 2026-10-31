/**
 * Adds translated strings to a screen-text locale file, keeping its format (sorted keys, one-space indent).
 *   node tools/i18n-add.mjs <code> <additions.json>
 * Refuses a translation that drops or invents a {placeholder}, and one for a key the English source does not have.
 */
import { readFileSync, writeFileSync } from "node:fs";

const [code, additionsPath] = process.argv.slice(2);
if (!code || !additionsPath) throw new Error("usage: node tools/i18n-add.mjs <code> <additions.json>");
const dir = new URL("../apps/web/src/lib/", import.meta.url);
const file = new URL(`locales-data/${code}.json`, dir);
const source = new Set(JSON.parse(readFileSync(new URL("i18n-source.json", dir), "utf8")));
const current = JSON.parse(readFileSync(file, "utf8"));
const add = JSON.parse(readFileSync(additionsPath, "utf8"));
const holes = (s) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(",");
for (const [k, v] of Object.entries(add)) {
  if (!source.has(k)) throw new Error(`not an English source string: ${k}`);
  if (holes(k) !== holes(v)) throw new Error(`placeholders differ for: ${k}\n  ${v}`);
  current[k] = v;
}
const sorted = Object.fromEntries(Object.keys(current).sort().map((k) => [k, current[k]]));
writeFileSync(file, `${JSON.stringify(sorted, null, 1)}\n`);
const missing = [...source].filter((k) => !(k in sorted));
console.log(`${code}: added ${Object.keys(add).length}, ${missing.length} still missing`);
if (missing.length) console.log(missing.map((m) => `  ${m}`).join("\n"));
