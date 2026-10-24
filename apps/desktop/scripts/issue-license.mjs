/**
 * Mints one licence for one customer: writes <output dir>/license.lic (who it's for, and when) and signs it
 * with the same key that signs updates, producing license.lic.sig next to it. Send both files to the customer
 * — when they choose license.lic in the app, it copies the pair into its data folder and verifies them; see
 * ensure_licensed() in src-tauri/src/main.rs. Never run against the private key you ship — this is an admin
 * tool, kept off any machine the app itself runs signed releases from.
 *
 * Usage: node scripts/issue-license.mjs "Customer name" <output dir> <path to signing-key.pem>
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [holder, outDir, privateKeyPath] = process.argv.slice(2);
if (!holder || !outDir || !privateKeyPath) {
  console.error(
    'Usage: node scripts/issue-license.mjs "Customer name" <output dir> <path to signing-key.pem>',
  );
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const licensePath = join(outDir, "license.lic");
writeFileSync(licensePath, JSON.stringify({ holder, issuedAt: new Date().toISOString() }));
execFileSync("npx", ["tauri", "signer", "sign", "-f", privateKeyPath, licensePath], {
  stdio: "inherit",
  shell: true,
  windowsHide: true,
});
console.log(`Issued ${licensePath} (+ .sig) for ${holder}. Send both files to the customer.`);
