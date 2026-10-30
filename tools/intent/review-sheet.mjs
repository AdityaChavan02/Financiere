// Writes the native-review sheet for one language's training phrasings: a seeded random sample of 100, with a tick column.
//   node tools/intent/review-sheet.mjs <hi|mr> <seed>
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { writeFileSync } from "node:fs";

const [lang, seedArg] = process.argv.slice(2);
const names = { hi: ["Hindi", "HI", "frames-hi.mjs"], mr: ["Marathi", "MR", "frames-mr.mjs"] };
if (!names[lang]) throw new Error("language must be hi or mr");
const [name, exportName, file] = names[lang];
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const data = await import(pathToFileURL(join(root, "tools", "intent", "data", file)).href);
const frames = data[exportName];
let seed = Number(seedArg ?? 20261031);
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const rows = Object.entries(frames).flatMap(([intent, list]) => list.map((text) => ({ intent, text })));
const pick = new Set();
while (pick.size < Math.min(100, rows.length)) pick.add(Math.floor(rnd() * rows.length));
const out = [
  `# Native review: ${name} training phrasings (B2)`,
  "",
  `Source: \`tools/intent/data/${file}\` (${rows.length} phrasings, 85 intents, written by the engineering side). A random sample of 100, seeded (${seedArg ?? 20261031}).`,
  "",
  `For the reviewer: tick the Ok column when the ${name} reads naturally to a native speaker and means the intent named. Write a correction in the last column if not. Mark a line 'no' if it is not how people speak. ${name} stays marked **unreviewed** in the language picker until the whole sample is ticked and this file is signed.`,
  "",
  "| # | Intent | Phrasing | Ok | Correction or note |",
  "|---|---|---|---|---|",
];
[...pick].sort((a, b) => a - b).forEach((i, n) => out.push(`| ${n + 1} | ${rows[i].intent} | ${rows[i].text} | | |`));
writeFileSync(join(root, "audit_reports", `REVIEW-${lang}.md`), out.join("\n") + "\n");
console.log(`wrote REVIEW-${lang}.md: ${pick.size} of ${rows.length}`);
