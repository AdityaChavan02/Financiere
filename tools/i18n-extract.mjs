// Screen strings (prompt F1): every text passed to trl("...") or t("...") in apps/web/src must be registered in
// apps/web/src/lib/i18n-source.json, so no string is added to a screen without being known to the translators.
//
//   node tools/i18n-extract.mjs            report per language; fails (exit 1) when a screen string is not registered
//   node tools/i18n-extract.mjs --write    rewrite the registry from the screens (run after adding a string on purpose)
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(root, "apps", "web", "src");
const REGISTRY = join(SRC, "lib", "i18n-source.json");
const CATALOGUES = join(SRC, "lib", "locales-data");

/** Text inside a double-quoted literal, with the escapes undone. */
const LITERAL = /(?<![\w.])(?:trl|t)\(\s*"((?:[^"\\\n]|\\.)*)"/g;

const PLURAL = /(?<![\w.])tn\(\s*[^,"]+,\s*"((?:[^"\\\n]|\\.)*)"\s*,\s*"((?:[^"\\\n]|\\.)*)"/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

/** Every screen string, with the files that use it. */
export function screenStrings(srcDir = SRC) {
  const found = new Map();
  for (const file of walk(srcDir)) {
    const text = readFileSync(file, "utf8");
    const add = (raw) => {
      const s = raw.replace(/\\(.)/g, "$1");
      if (!s.trim()) return;
      if (!found.has(s)) found.set(s, new Set());
      found.get(s).add(relative(srcDir, file).replace(/\\/g, "/"));
    };
    for (const m of text.matchAll(LITERAL)) add(m[1]);
    // a count with its noun, tn(n, "{n} bill due", "{n} bills due"): both forms are screen strings
    for (const m of text.matchAll(PLURAL)) {
      add(m[1]);
      add(m[2]);
    }
  }
  return found;
}

/** Problems: strings on screens that are not in the registry. Unused registry entries are reported separately. */
export function check(found, registry) {
  const known = new Set(registry);
  const unregistered = [...found.keys()].filter((s) => !known.has(s));
  const unused = registry.filter((s) => !found.has(s));
  return { unregistered, unused };
}

/** How many registered strings each language's catalogue translates (English is the source). */
export function coverage(registry, catalogueDir = CATALOGUES) {
  if (!existsSync(catalogueDir)) return {};
  const out = {};
  for (const f of readdirSync(catalogueDir).filter((x) => x.endsWith(".json"))) {
    const rows = JSON.parse(readFileSync(join(catalogueDir, f), "utf8"));
    const translated = registry.filter((s) => typeof rows[s] === "string" && rows[s].trim()).length;
    out[f.slice(0, -5)] = { translated, of: registry.length };
  }
  return out;
}

async function main() {
  const found = screenStrings();
  const registry = existsSync(REGISTRY) ? JSON.parse(readFileSync(REGISTRY, "utf8")) : [];
  if (process.argv.includes("--write")) {
    const sorted = [...found.keys()].sort((a, b) => a.localeCompare(b));
    writeFileSync(REGISTRY, JSON.stringify(sorted, null, 1) + "\n");
    console.log(`wrote ${sorted.length} strings to ${relative(root, REGISTRY)}`);
    return;
  }
  const { unregistered, unused } = check(found, registry);
  console.log(`screen strings: ${found.size}; registered: ${registry.length}`);
  for (const [lang, c] of Object.entries(coverage(registry))) console.log(`  ${lang}: ${c.translated} of ${c.of} translated`);
  if (unused.length) console.log(`registered but no longer on a screen: ${unused.length} (remove with --write)`);
  if (unregistered.length) {
    console.log(`NOT REGISTERED (${unregistered.length}):`);
    for (const s of unregistered.slice(0, 40)) console.log(`  "${s}"  in ${[...found.get(s)].join(", ")}`);
    console.log("GATE FAILED: a screen string must be registered (node tools/i18n-extract.mjs --write, then translate it)");
    process.exit(1);
  }
  console.log("GATE PASSED: every screen string is registered");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
