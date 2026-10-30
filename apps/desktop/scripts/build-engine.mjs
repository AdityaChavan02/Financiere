/**
 * Puts together everything the Windows app carries in src-tauri/resources/engine:
 *   engine.mjs      the engine and the whole API in one file (esbuild)
 *   node_modules/   the few packages that cannot be inlined: PGlite (WebAssembly + data files) and argon2 (a
 *                   compiled Windows module)
 *   models/         the speech model (Moonshine tiny, English, MIT, on onnxruntime) the voice pill uses, when it is on this machine
 *   node.exe        the Node runtime it runs on (this machine's, the version the tests ran with)
 *   migrations/     the database schema, applied on first start and after updates
 *   web/            the screens (apps/web/dist without source maps)
 * Run after `pnpm --filter @financer/web build`.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, "..");
const repo = join(desktop, "..", "..");
const out = join(desktop, "src-tauri", "resources", "engine");
const web = join(repo, "apps", "web", "dist");
if (!existsSync(join(web, "index.html")))
  throw new Error("Build the screens first: pnpm --filter @financer/web build");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 1. the engine and the API in one file
// onnxruntime-node is a native module the speech and voice code import directly: it is copied whole (below), never bundled.
// @aws-sdk/client-s3 is an optional S3 reader inside unzipper that this app never uses.
const external = ["@electric-sql/pglite", "@electric-sql/pglite-pgvector", "@node-rs/argon2", "@huggingface/transformers", "onnxruntime-node", "@aws-sdk/client-s3"];
await build({
  entryPoints: [join(desktop, "engine", "main.ts")],
  outfile: join(out, "engine.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: external.flatMap((p) => [p, `${p}/*`]),
  // some bundled packages are CommonJS and call require(); give the ES module one
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  legalComments: "none",
  logLevel: "warning",
  // ships inside the installer, so it has to be readable by the engine, not by a person: minified, names
  // shortened, no comments, no source map (sourcemap is left unset, which defaults to off)
  minify: true,
});

// 2. the packages kept outside the bundle, copied whole (with their own dependencies) from where pnpm put them
const copied = new Set();
// left out on purpose: sharp ships an LGPL image library and onnxruntime-web is the browser runtime; neither is used for speech
const skip = (n) => n === "sharp" || n === "onnxruntime-web" || n.startsWith("@img/");
function copyPackage(name, fromDir) {
  if (copied.has(name) || skip(name)) return;
  const req = createRequire(join(fromDir, "noop.js"));
  // the package folder: from its package.json if exported, else walk up from its entry point
  let pkgJson = null;
  try {
    pkgJson = req.resolve(`${name}/package.json`);
  } catch {
    try {
      let dir = dirname(req.resolve(name));
      while (dir !== dirname(dir) && !existsSync(join(dir, "package.json"))) dir = dirname(dir);
      pkgJson = join(dir, "package.json");
    } catch {
      return; // an optional platform package for another system
    }
  }
  const src = dirname(pkgJson);
  copied.add(name);
  cpSync(src, join(out, "node_modules", name), { recursive: true, dereference: true });
  const meta = JSON.parse(readFileSync(pkgJson, "utf8"));
  for (const dep of [
    ...Object.keys(meta.dependencies ?? {}),
    ...Object.keys(meta.optionalDependencies ?? {}),
  ])
    copyPackage(dep, src);
}
copyPackage("@electric-sql/pglite", desktop);
copyPackage("@electric-sql/pglite-pgvector", desktop);
copyPackage("@node-rs/argon2", join(repo, "apps", "api"));
// the speech and decision runtime (transformers.js, Apache-2.0, on onnxruntime, MIT) is optional: without it the voice pill offers typing
copyPackage("@huggingface/transformers", join(repo, "apps", "api"));
copyPackage("onnxruntime-node", join(repo, "apps", "api"));
// transformers.js imports sharp even when no image is read. Ours is an empty stand-in so sharp's LGPL image library is not shipped.
mkdirSync(join(out, "node_modules", "sharp"), { recursive: true });
writeFileSync(join(out, "node_modules", "sharp", "package.json"), JSON.stringify({ name: "sharp", version: "0.0.0", type: "module", main: "index.js" }));
writeFileSync(join(out, "node_modules", "sharp", "index.js"), "export default function sharp() { throw new Error('images are not supported in this build'); }\n");
// onnxruntime ships every system's binaries (about 290 MB); this installer is Windows x64 only
for (const other of ["darwin", "linux", "win32/arm64"]) rmSync(join(out, "node_modules", "onnxruntime-node", "bin", "napi-v6", other), { recursive: true, force: true });
for (const must of ["@electric-sql/pglite", "@electric-sql/pglite-pgvector", "@node-rs/argon2"])
  if (!copied.has(must)) throw new Error(`Could not find ${must} to copy`);

// 2b. the speech model, from the folder next to the repository (see docs/third-party/LICENCES.md); never from the network
const modelSrc = process.env.SPEECH_MODELS_SRC ?? join(repo, "..", "Financiere-models", "moonshine-tiny-onnx");
if (existsSync(join(modelSrc, "config.json")) && copied.has("@huggingface/transformers")) {
  cpSync(modelSrc, join(out, "models", "moonshine-tiny-onnx"), { recursive: true, filter: (p) => !/(int8|uint8|q4|fp16|bnb4|quantized).onnx$/.test(p) });
  console.log("speech model: Moonshine tiny (English) included");
} else {
  console.log("speech model: NOT included (no model folder at " + modelSrc + "), so the voice pill will offer typing only");
}

// 2c. the decision model's encoder (multilingual-e5-small, MIT, 8-bit); without it the built-in rules answer alone
const encoderSrc = process.env.ENCODER_SRC ?? join(repo, "..", "Financiere-models", "Xenova", "multilingual-e5-small");
if (existsSync(join(encoderSrc, "onnx", "model_quantized.onnx")) && copied.has("@huggingface/transformers")) {
  cpSync(encoderSrc, join(out, "models", "Xenova", "multilingual-e5-small"), { recursive: true });
  console.log("decision model: multilingual-e5-small included");
} else {
  console.log("decision model: NOT included (no encoder at " + encoderSrc + "), so the assistant will use its built-in rules only");
}

// 3. the runtime, 4. the schema, 5. the screens
cpSync(process.execPath, join(out, "node.exe"));
// the compiled argon2 module needs the Visual C++ runtime, which a fresh Windows may not have; Microsoft allows
// these files to sit next to the program ("app-local"), taken from the Visual Studio redistributable folder
const vs = "C:/Program Files (x86)/Microsoft Visual Studio";
const redist = existsSync(vs)
  ? readdirSync(vs)
      .flatMap((year) =>
        ["BuildTools", "Community", "Professional", "Enterprise"].map((ed) =>
          join(vs, year, ed, "VC", "Redist", "MSVC"),
        ),
      )
      .filter(existsSync)
      .flatMap((d) => readdirSync(d).map((v) => join(d, v, "x64")))
      .filter(existsSync)
      .flatMap((d) =>
        readdirSync(d)
          .filter((n) => /^Microsoft\.VC\d+\.CRT$/.test(n))
          .map((n) => join(d, n)),
      )
      .sort()
      .pop()
  : undefined;
if (!redist)
  throw new Error("Visual C++ redistributable files not found (install Visual Studio Build Tools)");
for (const dll of ["vcruntime140.dll", "vcruntime140_1.dll"]) cpSync(join(redist, dll), join(out, dll));
cpSync(join(repo, "apps", "api", "migrations"), join(out, "migrations"), { recursive: true });
cpSync(web, join(out, "web"), { recursive: true, filter: (src) => !src.endsWith(".map") });
writeFileSync(join(out, "package.json"), JSON.stringify({ type: "module", private: true }, null, 2));

const size = (p) =>
  statSync(p).isDirectory() ? readdirSync(p).reduce((s, f) => s + size(join(p, f)), 0) : statSync(p).size;
for (const part of readdirSync(out))
  console.log(
    `${relative(desktop, join(out, part)).padEnd(48)} ${(size(join(out, part)) / 1e6).toFixed(1)} MB`,
  );
console.log(`copied packages: ${[...copied].join(", ")}`);
