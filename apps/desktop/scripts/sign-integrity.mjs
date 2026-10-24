/**
 * Run after build-engine.mjs, before `tauri build`: writes resources/engine/integrity.json (a hash of every
 * file in that folder) and signs it with the same key that signs updates, producing integrity.json.sig next to
 * it. At startup the app recomputes the same hash and checks it against this signed manifest — see
 * verify_integrity() in src-tauri/src/main.rs, which this script's hashing must match exactly.
 *
 * Usage: node scripts/sign-integrity.mjs <path to signing-key.pem>
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const privateKeyPath = process.argv[2];
if (!privateKeyPath) {
  console.error("Usage: node scripts/sign-integrity.mjs <path to signing-key.pem>");
  process.exit(1);
}

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const engineDir = join(desktop, "src-tauri", "resources", "engine");

function collect(dir, base, out) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(base, full).split("\\").join("/");
    if (rel === "integrity.json" || rel === "integrity.json.sig") continue;
    if (statSync(full).isDirectory()) collect(full, base, out);
    else out.push(rel);
  }
}

const files = [];
collect(engineDir, engineDir, files);
files.sort();

let combined = "";
for (const rel of files) {
  const hash = createHash("sha256")
    .update(readFileSync(join(engineDir, rel)))
    .digest("hex");
  combined += `${rel}\n${hash}\n`;
}
const hash = createHash("sha256").update(combined).digest("hex");

const manifestPath = join(engineDir, "integrity.json");
writeFileSync(manifestPath, JSON.stringify({ hash, builtAt: new Date().toISOString() }));
execFileSync("npx", ["tauri", "signer", "sign", "-f", privateKeyPath, manifestPath], {
  stdio: "inherit",
  shell: true,
  windowsHide: true,
});
console.log(`Signed ${manifestPath} (${files.length} files covered).`);
