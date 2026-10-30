// The intent gate (prompt A5). One command that fails when a change would lower intent accuracy or break what the model
// was measured on.
//
//   node tools/intent/gate.mjs            checks: exams kept apart from training, the model's classes match the labels in
//                                         the engine, the word reader matches its engine twin (vitest), the standing checks
//   node tools/intent/gate.mjs --measure  also trains once and takes the exam (train.mjs --strict --fast): fails when the
//                                         gate is missed (95% right on answered requests, none never acted on)
//
// Exit 0 when everything passes, 1 otherwise. Wired to `pnpm gate:intent` and the release gate.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The intent names listed in INTENT_LABELS in the engine's source (plain text, so this script does not need the TypeScript build). */
export function labelsFromSource(src) {
  const block = /INTENT_LABELS:\s*Record<string,\s*string>\s*=\s*\{([\s\S]*?)\n\};/.exec(src);
  if (!block) throw new Error("INTENT_LABELS block not found in intent-model.ts");
  return [...block[1].matchAll(/^\s*([a-z_]+):/gm)].map((m) => m[1]);
}

/** Problems with the shipped head against the engine's labels. An empty list means it matches. */
export function checkHead(head, labels) {
  const classes = new Set(head.classes ?? []);
  const known = new Set(labels);
  const problems = [];
  const missing = labels.filter((l) => !classes.has(l));
  const unknown = [...classes].filter((c) => !known.has(c));
  if (missing.length) problems.push(`intent-head.json has no class for: ${missing.join(", ")}`);
  if (unknown.length) problems.push(`intent-head.json has classes with no label in the engine: ${unknown.join(", ")}`);
  if (new Set(head.classes ?? []).size !== (head.classes ?? []).length) problems.push("intent-head.json lists a class twice");
  if (!(typeof head.bar === "number" && head.bar > 0 && head.bar < 1)) problems.push(`intent-head.json bar is ${head.bar}, not between 0 and 1`);
  if ((head.W ?? []).length !== classes.size || (head.b ?? []).length !== classes.size) problems.push("intent-head.json weights do not have one row per class");
  return problems;
}

function run(cmd, args, cwd) {
  // only npx (a .cmd file on Windows) needs a shell; node itself lives in "C:Program Files", which a shell would split at the space
  const shell = process.platform === "win32" && cmd !== process.execPath;
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell });
  return r.status ?? 1;
}

async function main() {
  const measure = process.argv.includes("--measure");
  const failures = [];
  const head = JSON.parse(readFileSync(join(root, "apps", "api", "src", "agent", "intent-head.json"), "utf8"));
  const labels = labelsFromSource(readFileSync(join(root, "apps", "api", "src", "agent", "intent-model.ts"), "utf8"));

  console.log("1. the model's classes match the engine's labels");
  const headProblems = checkHead(head, labels);
  headProblems.forEach((p) => console.log("   " + p));
  if (headProblems.length) failures.push("head");

  console.log("2. exams are kept apart from training (exam guard)");
  if (run(process.execPath, [join(root, "tools", "intent", "exam-guard.mjs")], root) !== 0) failures.push("exam guard");

  console.log("3. the word reader and its engine twin make the same features, and the standing checks hold (vitest)");
  if (run("npx", ["vitest", "run", "test/intent-gate.test.ts", "test/intent-data-batch1.test.ts"], join(root, "apps", "api")) !== 0) failures.push("vitest");

  if (measure) {
    console.log("4. the gate is measured: train once, take the exam (strict)");
    const models = process.env.MODELS_DIR ?? join(root, "..", "Financiere-models");
    const code = run(process.execPath, [
      join(root, "tools", "intent", "train.mjs"),
      models,
      join(models, "intent-embeddings.json"),
      join(models, "clinc.json"),
      join(models, "datasets", "none-multilingual.json"),
      "--strict",
      "--fast",
    ], root);
    if (code !== 0) failures.push("measured gate");
  }

  if (failures.length) {
    console.log(`GATE FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(measure ? "GATE PASSED (measured)" : "GATE PASSED (checks only; run with --measure for the accuracy gate)");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
