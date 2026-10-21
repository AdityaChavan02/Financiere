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

The installer is `src-tauri/target/release/bundle/nsis/Financiere_<version>_x64-setup.exe`.

## How it fits together

| Piece | Where | What it does |
|---|---|---|
| Window | `src-tauri/src/main.rs` | Shows `splash/` while the engine starts, opens the engine's address when it prints `FINANCIERE_READY`, stops it on exit, one copy at a time |
| Engine | `engine/main.ts` | Data folder and key on first start, migrations (same checksums as the server), API, screens with the server's security headers, background jobs |
| Database pool | `engine/pglite-pool.ts` | One session shared safely: a transaction holds it alone, others wait, a request never waits on itself |
| Assembly | `scripts/build-engine.mjs` | `engine.mjs` (esbuild), PGlite and argon2, `node.exe`, migrations, screens into `src-tauri/resources/engine` |

## Run the engine without the window

```
FINANCIERE_DATA=<empty folder> FINANCIERE_RESOURCES=src-tauri/resources/engine FINANCIERE_PORT=3355 \
  src-tauri/resources/engine/node.exe src-tauri/resources/engine/engine.mjs
```

## Not done yet

- Code signing: until the installer is signed, Windows SmartScreen warns on install.
- Updates: no automatic updater yet; install a newer version over the old one (the data folder is kept).
- Windows notifications and start-with-Windows are not wired yet.
