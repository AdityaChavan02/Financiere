# Financiere for Windows

One installer; nothing else to set up. The app is a Tauri 2 window around a local engine: the same API and
screens as the server version, with the database (PGlite, Postgres compiled to WebAssembly) inside the engine
and every byte of data in `%APPDATA%\Financiere` (database, documents, `secrets.json` with the encryption key,
`engine.log`).

## Build the installer

Needs: Rust (stable, MSVC), Visual Studio Build Tools with C++, Node 22+, pnpm. The first build downloads the
Rust crates and NSIS.

```
pnpm install
pnpm --filter @financer/web build
pnpm --filter @financer/desktop build
```

The installer is `src-tauri/target/release/bundle/nsis/Financiere_<version>_x64-setup.exe`. Before packaging a
release, sign the integrity manifest (see "Updates and release signing" below) so the signed build will pass
its own tamper check.

## How it fits together

| Piece | Where | What it does |
|---|---|---|
| Window | `src-tauri/src/main.rs` | Shows `splash/` while the engine starts, opens the engine's address when it prints `FINANCIERE_READY`, stops it on exit, one copy at a time |
| Engine | `engine/main.ts` | Data folder and key on first start, a backup of the database before any migration, migrations (same checksums as the server), API, screens with the server's security headers, background jobs |
| Database pool | `engine/pglite-pool.ts` | One session shared safely: a transaction holds it alone, others wait, a request never waits on itself |
| Assembly | `scripts/build-engine.mjs` | `engine.mjs` (esbuild), PGlite and argon2, `node.exe`, migrations, screens into `src-tauri/resources/engine` |
| Integrity manifest | `scripts/sign-integrity.mjs` | Hashes everything in `resources/engine` and signs the manifest; a release build with a missing or wrong manifest refuses to start |
| Licensing | `scripts/issue-license.mjs` | Mints one signed `license.lic` per customer; a release build with no valid licence in its data folder asks for one before starting |

## Updates and release signing

A release build (not `cargo tauri dev`) checks two signed things before it will start the engine, both signed
with the same key pair that signs updates (`Financiere-signing-key.pem`, kept outside the repository — back it
up; losing it breaks updates, licences, and the tamper check for every copy already installed):

1. **Integrity** — `resources/engine/integrity.json` + `.sig` must be present and match the files actually on
   disk. Run `pnpm sign:integrity <path to signing-key.pem>` after `build-engine.mjs`, before `tauri build`, so
   the signed installer carries a manifest that matches its own contents.
2. **Licence** — `%APPDATA%\Financiere\license.lic` + `.sig` must verify. Issue one per customer with
   `pnpm license:issue "Customer name" <output dir> <path to signing-key.pem>` and send both files; the app's
   "Choose licence file…" prompt copies them into place.

Both checks are skipped entirely in debug builds, so `cargo tauri dev` and a developer's own build need neither.

To publish an update: bump the version, rebuild, sign the integrity manifest, sign the installer itself with
`tauri signer sign` (binding `--app-version`), write a `latest.json` manifest, and push all three to the public
`Financiere-releases` repository (binaries only — never source). Installed copies check for one automatically a
few seconds after launch and, on confirmation, download, verify, install, and restart.

## Run the engine without the window

```
FINANCIERE_DATA=<empty folder> FINANCIERE_RESOURCES=src-tauri/resources/engine FINANCIERE_PORT=3355 \
  src-tauri/resources/engine/node.exe src-tauri/resources/engine/engine.mjs
```

## Not done yet

- Code signing: until the installer is signed, Windows SmartScreen warns on install.
- Updates: no automatic updater yet; install a newer version over the old one (the data folder is kept).
- Windows notifications and start-with-Windows are not wired yet.
