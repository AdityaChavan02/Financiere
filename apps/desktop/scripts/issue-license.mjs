/**
 * Mints one licence for one customer: writes <output dir>/license.lic (who it's for, and when) and signs it
 * with the same key that signs updates, producing license.lic.sig next to it. Send both files to the customer
 * — when they choose license.lic in the app, it copies the pair into its data folder and verifies them; see
 * ensure_licensed() in src-tauri/src/main.rs. Never run against the private key you ship — this is an admin
 * tool, kept off any machine the app itself runs signed releases from.
 *
 * Usage: node scripts/issue-license.mjs "Customer name" <output dir> <path to signing-key.pem> [--months N | --until YYYY-MM-DD] [--seats N]
 *   --months N   the licence ends N calendar months from today (a tester: --months 3)
 *   --until D    the licence ends on that day (the day itself is still covered)
 *   --seats N    how many people may use it (a family plan: 4); recorded for the app to show
 * With neither --months nor --until the licence has no end date, as before.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { endDay, seatCount } from "./license-dates.mjs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = args.splice(i, 2);
  return value;
};
const months = flag("--months");
const until = flag("--until");
const seats = flag("--seats");
const [holder, outDir, privateKeyPath] = args;
if (!holder || !outDir || !privateKeyPath || args.length !== 3 || (months && until)) {
  console.error(
    'Usage: node scripts/issue-license.mjs "Customer name" <output dir> <path to signing-key.pem> [--months N | --until YYYY-MM-DD] [--seats N]',
  );
  process.exit(1);
}

let expiresAt;
let seatsNumber;
try {
  expiresAt = endDay(new Date(), months, until);
  seatsNumber = seatCount(seats);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const licensePath = join(outDir, "license.lic");
writeFileSync(
  licensePath,
  JSON.stringify({
    holder,
    issuedAt: new Date().toISOString(),
    ...(expiresAt ? { expiresAt } : {}),
    ...(seatsNumber ? { seats: seatsNumber } : {}),
  }),
);
execFileSync("npx", ["tauri", "signer", "sign", "-f", privateKeyPath, licensePath], {
  stdio: "inherit",
  shell: true,
  windowsHide: true,
});
console.log(
  `Issued ${licensePath} (+ .sig) for ${holder}${expiresAt ? `, valid until ${expiresAt}` : ", with no end date"}${seatsNumber ? `, ${seatsNumber} seat(s)` : ""}. Send both files to the customer.`,
);
