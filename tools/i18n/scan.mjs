/**
 * Finds every piece of visible English in the web app's components (prompt F1), with the compiler's own parser:
 *   - text between tags:            <p>Add an account</p>
 *   - words in these attributes:    placeholder, title, aria-label, alt, label, description, emptyLabel, helperText, tooltip
 * and, with --wrap, rewrites each to go through the translator: t("...") from "@/lib/i18n". Strings with variables are
 * left alone (a template string is not a sentence a translator can take), as are code, numbers and one-character labels.
 *
 *   node tools/i18n/scan.mjs                 list how many strings there are and where
 *   node tools/i18n/scan.mjs --json out.json write the unique list (for translation)
 *   node tools/i18n/scan.mjs --wrap          rewrite the source files in place (review the diff, run tsc and the tests)
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "web");
const require = createRequire(join(root, "package.json"));
const ts = require("typescript");
const ATTRS = new Set(["placeholder", "title", "aria-label", "alt", "label", "description", "emptyLabel", "helperText", "tooltip", "content"]);
// text inside these elements is not for translating (code, keys, numbers shown as-is)
const SKIP_TAGS = new Set(["code", "kbd", "pre", "style", "script", "svg", "path", "text", "tspan"]);
const SKIP_FILES = /(\.test\.|\.spec\.|[\\/]lib[\\/](i18n|locales|quotes|walkthroughs)\.|[\\/]e2e[\\/]|test-setup)/;

function files(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx$/.test(e) && !SKIP_FILES.test(p)) out.push(p);
  }
  return out;
}

/** A sentence people read: has letters, is not a single character, not an identifier, URL, path, or all-caps code. */
function worth(text) {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 2 || !/\p{L}{2,}/u.test(t)) return false;
  if (/^[\w.-]+@[\w.-]+$/.test(t) || /^(https?:|\/|#|\.|[a-z]+[A-Z][a-z]+$)/.test(t)) return false;
  if (/^[A-Z0-9_]+$/.test(t) && t.length < 6) return false;
  if (/[{}<>]|=>|\b(function|const|return)\b/.test(t)) return false;
  return true;
}

const edits = [];
const found = new Map();
function note(file, text) {
  const e = found.get(text) ?? { count: 0, files: new Set() };
  e.count++; e.files.add(relative(root, file)); found.set(text, e);
}

for (const file of files(join(root, "src"))) {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let uses = false;
  const visit = (node, skip) => {
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText(sf);
      skip = skip || SKIP_TAGS.has(tag);
    }
    // only text that is the whole content of its element: a piece of a sentence split around a variable or a tag cannot be
    // translated on its own and is left for a hand-written template
    const alone = (n) => ts.isJsxText(n) && n.parent && ts.isJsxElement(n.parent) && n.parent.children.filter((c) => !(ts.isJsxText(c) && c.getText(sf).trim() === "")).length === 1;
    if (!skip && ts.isJsxText(node) && alone(node)) {
      const raw = node.getText(sf);
      const text = raw.replace(/\s+/g, " ");
      const trimmed = text.trim();
      if (worth(trimmed)) {
        const lead = /^\s/.test(raw) ? (raw.match(/^\s*/)[0].includes("\n") ? "" : " ") : "";
        const tail = /\s$/.test(raw) ? (raw.match(/\s*$/)[0].includes("\n") ? "" : " ") : "";
        note(file, trimmed);
        edits.push({ file, start: node.getStart(sf, true) - (node.getFullStart() === node.getStart(sf, true) ? 0 : 0), end: node.end, from: node.pos, text: raw, repl: `${raw.match(/^\s*/)[0]}{t(${JSON.stringify(trimmed)})}${raw.match(/\s*$/)[0]}`.replace(/\{t\(("(?:[^"\\]|\\.)*")\)\}/, (m) => m), lead, tail });
        uses = true;
      }
    }
    if (!skip && ts.isJsxAttribute(node) && ATTRS.has(node.name.getText(sf)) && node.initializer && ts.isStringLiteral(node.initializer)) {
      const text = node.initializer.text;
      if (worth(text)) {
        note(file, text.trim());
        edits.push({ file, start: node.initializer.getStart(sf), end: node.initializer.end, repl: `{t(${JSON.stringify(text)})}` });
        uses = true;
      }
    }
    ts.forEachChild(node, (c) => visit(c, skip));
  };
  visit(sf, false);
  if (uses) {
    for (const e of edits) if (e.file === file) e.needsImport = !/from "@\/lib\/i18n"/.test(src) || !/\bt\b[^a-z]*\}\s*from "@\/lib\/i18n"|\{[^}]*\bt\b[^}]*\}\s*from "@\/lib\/i18n"/.test(src);
  }
}

const unique = [...found.keys()].sort();
console.log(`${found.size} unique strings, ${[...found.values()].reduce((a, e) => a + e.count, 0)} places, in ${new Set([...found.values()].flatMap((e) => [...e.files])).size} files`);
if (process.argv.includes("--json")) {
  const out = process.argv[process.argv.indexOf("--json") + 1];
  writeFileSync(out, JSON.stringify(unique, null, 0));
  console.log("wrote", out);
}

if (process.argv.includes("--wrap")) {
  const byFile = new Map();
  for (const e of edits) (byFile.get(e.file) ?? byFile.set(e.file, []).get(e.file)).push(e);
  let changed = 0;
  for (const [file, list] of byFile) {
    let src = readFileSync(file, "utf8");
    const crlf = src.includes("\r\n");
    if (crlf) src = src.replace(/\r\n/g, "\n");
    // the offsets were taken on the original text: if it had CRLF, recompute by re-parsing is not needed because we normalised above
    // only when the file has no CRLF; otherwise skip the file to be safe
    if (crlf) { console.log("skipped (CRLF line endings):", relative(root, file)); continue; }
    list.sort((a, b) => b.start - a.start);
    for (const e of list) {
      if (e.text !== undefined) {
        // JSX text: keep the original surrounding whitespace, wrap the words
        const raw = src.slice(e.from, e.end);
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
        src = src.slice(0, e.from) + `${m[1]}{t(${JSON.stringify(m[2].replace(/\s+/g, " "))})}${m[3]}` + src.slice(e.end);
      } else src = src.slice(0, e.start) + e.repl + src.slice(e.end);
    }
    if (!/import\s*\{[^}]*\bt\b[^}]*\}\s*from\s*"@\/lib\/i18n"/.test(src)) {
      const m = /import\s*\{([^}]*)\}\s*from\s*"@\/lib\/i18n";/.exec(src);
      if (m) src = src.replace(m[0], `import {${m[1].trimEnd()}${m[1].trim() ? ", " : " "}t } from "@/lib/i18n";`);
      else {
        const lastImport = [...src.matchAll(/^import[\s\S]*?;\s*$/gm)].pop();
        const at = lastImport ? lastImport.index + lastImport[0].length : 0;
        src = `${src.slice(0, at)}\nimport { t } from "@/lib/i18n";${src.slice(at)}`;
      }
    }
    writeFileSync(file, src);
    changed++;
  }
  console.log(`rewrote ${changed} files`);
}
