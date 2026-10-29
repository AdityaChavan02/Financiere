/**
 * Runs the whole app in a browser, with hot reload, so a change can be seen in seconds instead of after an installer
 * build. It starts the real desktop engine (the same API and database as the installed app, PGlite) from source on
 * port 3201, and the web dev server on http://localhost:5173 in front of it.
 *
 * Usage: node tools/dev-browser.mjs [data folder]
 *
 * Data lives in a separate folder (default: ../Financiere-dev-data, next to the repo), never in the installed app's data
 * folder, so trying things here cannot touch the real household. Delete that folder to start again from nothing.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const data = resolve(process.argv[2] ?? join(repo, "..", "Financiere-dev-data"));
const res = join(data, "_resources");

// the engine wants a resources folder with the migrations; the screens come from the dev server, so web/ is a stub
mkdirSync(join(res, "web"), { recursive: true });
cpSync(join(repo, "apps", "api", "migrations"), join(res, "migrations"), { recursive: true });
if (!existsSync(join(res, "web", "index.html"))) writeFileSync(join(res, "web", "index.html"), "<!doctype html><title>dev</title>");

const env = {
  ...process.env,
  FINANCIERE_DATA: data,
  FINANCIERE_RESOURCES: res,
  FINANCIERE_PORT: "3201",
  // a person never sets this; it lets the browser sign in repeatedly while developing
  LOGIN_RATE_LIMIT_PER_MINUTE: "600",
};
const run = (label, cmd, args, cwd, extra = {}) => {
  const child = spawn(cmd, args, { cwd, env: { ...env, ...extra }, shell: true, windowsHide: true });
  const tag = (chunk) => String(chunk).split("\n").filter(Boolean).forEach((l) => console.log(`[${label}] ${l}`));
  child.stdout.on("data", tag);
  child.stderr.on("data", tag);
  child.on("exit", (code) => console.log(`[${label}] exited with ${code}`));
  return child;
};

console.log(`Data folder: ${data}`);
const engine = run("engine", "pnpm", ["--filter", "@financer/desktop", "exec", "tsx", "engine/main.ts"], repo);
// give the engine a moment to open its port before the screens start proxying to it
setTimeout(() => run("web", "pnpm", ["--filter", "@financer/web", "dev", "--host", "127.0.0.1"], repo, { API_URL: "http://127.0.0.1:3201" }), 4000);

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { engine.kill(); process.exit(0); });
