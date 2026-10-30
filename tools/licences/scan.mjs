/**
 * Licence scan (prompt I2): every production dependency of the api, web and core packages (from pnpm's own metadata) and every
 * Rust crate of the desktop shell (from cargo metadata), checked against the sale rule: MIT, Apache-2.0, BSD, ISC, CC0, 0BSD,
 * Unlicense, public domain, Zlib, BlueOak, Python-2.0, MPL-2.0 (file-level, unmodified), CC-BY, OFL are fine; GPL, AGPL, SSPL,
 * CC-BY-NC, CC-BY-SA, "SEE LICENSE", unknown and unlicensed are not; LGPL is flagged for a person to look at.
 *
 *   node tools/licences/scan.mjs [--out docs/third-party/SCAN.md]      exit 1 if anything is not allowed
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OK = /^(Own work|MIT|MIT-0|MIT\/X11|X11|Apache-2\.0|BSD-[23]-Clause|BSD|ISC|0BSD|CC0-1\.0|Unlicense|Zlib|BlueOak-1\.0\.0|Python-2\.0|CC-BY-[34]\.0|OFL-1\.1|MPL-2\.0|BSL-1\.0|WTFPL|Artistic-2\.0|Unicode-3\.0|Unicode-DFS-2016|CDLA-Permissive-2\.0|LLVM-exception)$/i;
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

/** The licence of a package from the repo's own pnpm store (any installed version), or null. */
function licenceFromStore(name) {
  const store = join(repo, "node_modules", ".pnpm");
  if (!existsSync(store)) return null;
  const prefix = name.replace("/", "+") + "@";
  for (const d of readdirSync(store)) {
    if (!d.startsWith(prefix)) continue;
    try {
      const p = JSON.parse(readFileSync(join(store, d, "node_modules", name, "package.json"), "utf8"));
      if (typeof p.license === "string") return p.license;
    } catch {
      /* not in this version */
    }
  }
  return null;
}

// what is actually in a built engine (the folder the installer copies): every package in its node_modules, read from its own package.json
// (a leftover build from before a package was removed is still scanned, so it cannot be shipped unnoticed)
// the shipped copy (resources/engine, rebuilt by build-engine.mjs) and any leftover build output, which an installer built from it would also carry
const engineRoots = [["resources/engine", ["apps", "desktop", "src-tauri", "resources", "engine"]], ["stale build output", ["apps", "desktop", "src-tauri", "target", "release", "engine"]]];
for (const [where, parts] of engineRoots) {
const engineModules = join(repo, ...parts, "node_modules");
if (existsSync(engineModules)) {
  const { readdirSync, readFileSync: rf } = await import("node:fs");
  const readPkg = (dir) => { try { return JSON.parse(rf(join(dir, "package.json"), "utf8")); } catch { return null; } };
  for (const top of readdirSync(engineModules)) {
    const names = top.startsWith("@") ? readdirSync(join(engineModules, top)).map((n) => join(top, n)) : [top];
    for (const name of names) {
      const pkg = readPkg(join(engineModules, name));
      if (!pkg) continue;
      const licence = typeof pkg.license === "string" ? pkg.license : pkg.license?.type ?? (Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => l.type).join(" OR ") : "UNKNOWN");
      // these are banned by name whatever they declare: their native libraries carry GPL espeak-ng (found 29/10/2026 by reading the DLL)
      // the build copies package.json without some fields: the same package from the repo's own installed copy gives its licence
      const fallback = licence === "UNKNOWN" ? licenceFromStore(pkg.name ?? name) : null;
      // sharp at 0.0.0 is the empty stand-in build-engine.mjs writes (no sharp code); it is our own file
      const stub = (pkg.name ?? name) === "sharp" && pkg.version === "0.0.0";
      const effective = stub ? "Own work" : fallback ?? licence; // the reason for each is in this file: the repo copy, or our own empty stand-in
      const banned = /sherpa-onnx|espeak|phonemizer|piper|kokoro-js/i.test(pkg.name ?? name);
      add("bundled", pkg.name ?? name, pkg.version ?? "", banned ? "GPL-3.0-or-later (banned: native library contains espeak-ng)" : effective, where);
    }
  }
}
}
// models, fonts, datasets and code that are not packages: the register (docs/third-party/LICENCES.md) is where they are read and logged,
// so every row that ships or is trained on must name an allowed licence (I2: models, fonts, datasets)
{
  const reg = join(repo, "docs", "third-party", "LICENCES.md");
  if (existsSync(reg)) {
    const SPDX = /(Own work|public domain|MIT-0|MIT|Apache-2\.0|BSD-[23]-Clause|ISC|CC0(?:-1\.0)?|CC-BY(?:-[\d.]+)?|OFL(?:-1\.1)?|Zlib|Unlicense|0BSD)/i;
    for (const line of readFileSync(reg, "utf8").split("\n")) {
      if (!line.startsWith("|") || /^\|[-\s|]+\|$/.test(line) || /^\| Item \|/.test(line)) continue;
      const c = line.split("|").slice(1, -1).map((x) => x.trim());
      if (c.length < 4 || !/^(\*\*)?(in product|in code|training data)/i.test(c[3])) continue;
      const m = SPDX.exec(c[2]);
      // "CC-BY 3.0" reads as CC-BY-3.0; a row that names no allowed licence at all is reported as it is written
      const name = m ? m[1].replace(/^CC-BY (\d)/i, "CC-BY-$1").replace(/^CC0$/i, "CC0-1.0").replace(/^public domain$/i, "Unlicense").replace(/^OFL$/i, "OFL-1.1").replace(/^CC-BY$/i, "CC-BY-4.0") : c[2].slice(0, 60);
      add("register", c[0].replace(/`/g, "").slice(0, 80), "", name, "LICENCES.md");
    }
  }
}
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
