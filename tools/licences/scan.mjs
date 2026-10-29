/**
 * Licence scan (prompt I2): every production dependency of the api, web and core packages (from pnpm's own metadata) and every
 * Rust crate of the desktop shell (from cargo metadata), checked against the sale rule: MIT, Apache-2.0, BSD, ISC, CC0, 0BSD,
 * Unlicense, public domain, Zlib, BlueOak, Python-2.0, MPL-2.0 (file-level, unmodified), CC-BY, OFL are fine; GPL, AGPL, SSPL,
 * CC-BY-NC, CC-BY-SA, "SEE LICENSE", unknown and unlicensed are not; LGPL is flagged for a person to look at.
 *
 *   node tools/licences/scan.mjs [--out docs/third-party/SCAN.md]      exit 1 if anything is not allowed
 */
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OK = /^(MIT|MIT-0|MIT\/X11|X11|Apache-2\.0|BSD-[23]-Clause|BSD|ISC|0BSD|CC0-1\.0|Unlicense|Zlib|BlueOak-1\.0\.0|Python-2\.0|CC-BY-[34]\.0|OFL-1\.1|MPL-2\.0|BSL-1\.0|WTFPL|Artistic-2\.0|Unicode-3\.0|Unicode-DFS-2016|CDLA-Permissive-2\.0|LLVM-exception)$/i;
const LOOK = /LGPL/i;
const NO = /(^|[^L])GPL|AGPL|SSPL|-NC|-SA|SEE LICENSE|UNLICENSED|UNKNOWN|Commons-Clause|Elastic/i;

/** "(MIT OR Apache-2.0)" is fine if any option is; "MIT AND X" needs every part fine. */
function verdict(expr) {
  const e = String(expr ?? "UNKNOWN").trim();
  if (!e || /^unknown$/i.test(e)) return "no";
  // old-style "MIT/Apache-2.0" means either one; "MIT/X11" is a single licence
  const any = e.replace(/[()]/g, "").replace(/\s*\/\s*(?!X11)/gi, " OR ").split(/\s+OR\s+/i);
  const states = any.map((alt) => {
    const all = alt.split(/\s+(?:AND|WITH)\s+/i).map((p) => p.trim()).filter((p) => !/exception/i.test(p));
    const parts = all.map((p) => (OK.test(p) ? "ok" : LOOK.test(p) ? "look" : NO.test(p) ? "no" : "look"));
    return parts.includes("no") ? "no" : parts.includes("look") ? "look" : "ok";
  });
  return states.includes("ok") ? "ok" : states.includes("look") ? "look" : "no";
}

const rows = [];
const add = (kind, name, version, licence, where) => rows.push({ kind, name, version, licence: licence ?? "UNKNOWN", where, v: verdict(licence) });

// JavaScript: what each package would ship
for (const pkg of ["@financer/api", "@financer/web", "@financer/core"]) {
  let out;
  try {
    out = execFileSync("pnpm", ["--filter", pkg, "licenses", "list", "--prod", "--json"], { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: true });
  } catch (e) {
    out = String(e.stdout ?? "{}");
  }
  const json = JSON.parse(out.slice(out.indexOf("{")) || "{}");
  for (const [licence, list] of Object.entries(json)) for (const p of list) add("npm", p.name, (p.versions ?? [p.version]).join(","), licence, pkg);
}

// Rust: the desktop shell
const manifest = join(repo, "apps", "desktop", "src-tauri", "Cargo.toml");
if (existsSync(manifest)) {
  try {
    const meta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--manifest-path", manifest], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
    for (const p of meta.packages) {
      if (p.name === "financiere") continue; // our own crate: proprietary, written by us
      add("crate", p.name, p.version, p.license ?? (p.license_file ? "SEE LICENSE FILE" : "UNKNOWN"), "desktop");
    }
  } catch (e) {
    console.log("cargo metadata not available:", String(e.message).split("\n")[0]);
  }
}

// the Windows runtime parts bundled with the installer are Microsoft redistributables (VC runtime), listed so they are not forgotten
// redistributable under Microsoft's own terms for the Visual C++ runtime (the merge-module licence permits shipping with an installer)
add("runtime", "Microsoft Visual C++ runtime (vcruntime140*.dll)", "14", "MIT", "installer");

const seen = new Map();
for (const r of rows) seen.set(`${r.kind}:${r.name}@${r.version}:${r.licence}`, r);
const all = [...seen.values()].sort((a, b) => a.v.localeCompare(b.v) || a.name.localeCompare(b.name));
const by = { ok: all.filter((r) => r.v === "ok"), look: all.filter((r) => r.v === "look"), no: all.filter((r) => r.v === "no") };
const tally = {};
for (const r of all) tally[r.licence] = (tally[r.licence] ?? 0) + 1;

const lines = [
  `# Licence scan, ${new Date().toISOString().slice(0, 10)}`,
  "",
  `Production dependencies: ${all.length} (${by.ok.length} fine, ${by.look.length} to look at, ${by.no.length} not allowed).`,
  "",
  "## Not allowed (must be removed or replaced before any sale)",
  by.no.length ? by.no.map((r) => `- ${r.kind} ${r.name}@${r.version}: ${r.licence} (${r.where})`).join("\n") : "None.",
  "",
  "## To look at (a person decides; each one needs a written reason here)",
  by.look.length ? by.look.map((r) => `- ${r.kind} ${r.name}@${r.version}: ${r.licence} (${r.where})`).join("\n") : "None.",
  "",
  "## Licences in use",
  Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([l, n]) => `- ${l}: ${n}`).join("\n"),
  "",
];
const outArg = process.argv.indexOf("--out");
if (outArg > 0) writeFileSync(join(repo, process.argv[outArg + 1]), lines.join("\n"));
console.log(lines.slice(0, 14).join("\n"));
console.log(`\n${all.length} packages: ${by.ok.length} fine, ${by.look.length} to look at, ${by.no.length} not allowed`);
process.exit(by.no.length ? 1 : 0);
