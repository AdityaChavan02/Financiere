/**
 * Cuts a release: bumps the desktop app's version, builds the web screens and the engine, signs the integrity
 * manifest and the installer itself, writes the update manifest, and publishes everything to the public
 * Financiere-releases repository (installer + signatures + manifest only — never source).
 *
 * Usage: node scripts/release.mjs <patch|minor|major|x.y.z> <path to signing-key.pem> ["release notes"] [--no-publish]
 *
 * Nothing is built, signed or published unless the tests pass first. --no-publish stops after the installer is
 * built and signed, so it can be tried on this machine before anything leaves it.
 *
 * Needs: gh (authenticated, with push access to AdityaChavan02/Financiere-releases), the Rust/Tauri build
 * toolchain, and the private signing key — never run this with that key anywhere it could end up committed.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const noPublish = process.argv.includes("--no-publish");
// --license=<folder holding license.lic and license.lic.sig>: bundle that person's licence in the installer, so the app
// starts without asking for one. The pair is checked by the app exactly like a chosen file (see ensure_licensed).
const licenseDir = process.argv.find((a) => a.startsWith("--license="))?.slice("--license=".length);
const [bump, privateKeyPath, notes = "Bug fixes and improvements."] = process.argv
  .slice(2)
  .filter((a) => !a.startsWith("--"));
if (!(["patch", "minor", "major"].includes(bump) || /^\d+\.\d+\.\d+$/.test(bump)) || !privateKeyPath) {
  console.error(
    'Usage: node scripts/release.mjs <patch|minor|major|x.y.z> <path to signing-key.pem> ["release notes"]',
  );
  process.exit(1);
}

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(desktop, "..", "..");
// pnpm and npx are .cmd shims on Windows and need a shell; node and gh are real programs, and a shell would split
// arguments that contain spaces (a release title or notes)
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, {
    cwd,
    stdio: "inherit",
    windowsHide: true,
    shell: cmd === "pnpm" || cmd === "npx",
  });

// ---- 1. bump the version everywhere the bundle reads it from
const tauriConfPath = join(desktop, "src-tauri", "tauri.conf.json");
const tauriConf = JSON.parse(readFileSync(tauriConfPath, "utf8"));
const [major, minor, patch] = tauriConf.version.split(".").map(Number);
const version = /^\d/.test(bump)
  ? bump
  : bump === "major"
    ? `${major + 1}.0.0`
    : bump === "minor"
      ? `${major}.${minor + 1}.0`
      : `${major}.${minor}.${patch + 1}`;

tauriConf.version = version;
writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`);

const pkgPath = join(desktop, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.version = version;
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

const cargoTomlPath = join(desktop, "src-tauri", "Cargo.toml");
writeFileSync(
  cargoTomlPath,
  readFileSync(cargoTomlPath, "utf8").replace(/^version = ".+"$/m, `version = "${version}"`),
);

console.log(`Releasing Financiere ${version} (${bump})`);

// ---- 1b. the tests gate everything after this: a failing build must never be signed or published
run("pnpm", ["--filter", "@financer/core", "test"], repo);
run("pnpm", ["--filter", "@financer/web", "test"], repo);
run("pnpm", ["--filter", "@financer/desktop", "test"], repo);
run("pnpm", ["--filter", "@financer/api", "exec", "vitest", "run", "src"], repo);

// ---- 2. build the screens, then the engine, then sign what the engine folder actually contains
run("pnpm", ["--filter", "@financer/web", "build"], repo);
run("node", ["scripts/build-engine.mjs"], desktop);
// the licence folder is outside resources/engine, so the signed integrity manifest does not cover it
const licenseOut = join(desktop, "src-tauri", "resources", "license");
rmSync(licenseOut, { recursive: true, force: true });
mkdirSync(licenseOut, { recursive: true });
if (licenseDir) {
  for (const name of ["license.lic", "license.lic.sig"]) {
    if (!existsSync(join(licenseDir, name))) throw new Error(`--license folder has no ${name}`);
    copyFileSync(join(licenseDir, name), join(licenseOut, name));
  }
  console.log(`Bundling the licence from ${licenseDir}`);
} else writeFileSync(join(licenseOut, "README.txt"), "No licence is bundled in this installer.\n");
run("cargo", ["test"], join(desktop, "src-tauri"));
run("node", ["scripts/sign-integrity.mjs", privateKeyPath], desktop);

// ---- 3. package the signed installer
run("npx", ["tauri", "build"], desktop);

const bundleDir = join(desktop, "src-tauri", "target", "release", "bundle", "nsis");
// exactly this version's installer: an older one left in the folder must never be signed or published instead
const installerName = `Financiere_${version}_x64-setup.exe`;
if (!readdirSync(bundleDir).includes(installerName)) throw new Error(`No ${installerName} in ${bundleDir}`);
const installerPath = join(bundleDir, installerName);

// ---- 4. sign the installer itself, bound to this version (requireSignedVersion-compatible)
run(
  "npx",
  ["tauri", "signer", "sign", "-f", privateKeyPath, "--app-version", version, installerPath],
  desktop,
);
const signature = readFileSync(`${installerPath}.sig`, "utf8").trim();

// ---- 5. the manifest installed copies poll for
const tag = `v${version}`;
const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url: `https://github.com/AdityaChavan02/Financiere-releases/releases/download/${tag}/${installerName}`,
    },
  },
};
const manifestPath = join(desktop, "src-tauri", "target", "release", "bundle", "nsis", "latest.json");
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

if (noPublish) {
  console.log(`Built and signed ${installerPath}. Not published (--no-publish).`);
  process.exit(0);
}

// ---- 6. publish installer + its signature + the manifest to the public releases repo (never source)
run(
  "gh",
  [
    "release",
    "create",
    tag,
    installerPath,
    `${installerPath}.sig`,
    manifestPath,
    "--repo",
    "AdityaChavan02/Financiere-releases",
    "--title",
    `Financiere ${version}`,
    "--notes",
    notes,
  ],
  desktop,
);

console.log(
  `Published ${tag}. Installed copies will offer this update a few seconds after their next launch.`,
);
