// Review sheet for the screen text of one language (prompt F2): English | draft | tick, for a native speaker.
//
//   node tools/i18n-review.mjs hi mr          writes audit_reports/UI-REVIEW-hi.md and UI-REVIEW-mr.md
//
// When a reviewer has ticked every row and corrected the wrong ones in apps/web/src/lib/locales-data/<code>.json, add the
// code to REVIEWED_LANGUAGES in apps/web/src/lib/i18n.ts; the language picker then stops saying "draft translation".
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lib = join(root, "apps", "web", "src", "lib");
const source = JSON.parse(readFileSync(join(lib, "i18n-source.json"), "utf8"));
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

for (const code of process.argv.slice(2)) {
  const cat = JSON.parse(readFileSync(join(lib, "locales-data", `${code}.json`), "utf8"));
  const missing = source.filter((s) => !cat[s]);
  const lines = [
    `# Screen text review: ${code}`,
    "",
    `${source.length} strings, ${source.length - missing.length} translated, ${missing.length} still English. A native speaker ticks each row that reads naturally and writes the fix beside the ones that do not. Keep "money in", "money out", "left to spend" and "bills to pay" in the same plain words everywhere. Product names (Warren) stay as they are. Numbers, dates (DD/MM/YYYY) and amounts are never changed.`,
    "",
    "| # | English | Draft | OK |",
    "|---|---------|-------|----|",
    ...source.map((s, i) => `| ${i + 1} | ${cell(s)} | ${cat[s] ? cell(cat[s]) : "(not translated)"} |  |`),
    "",
  ];
  writeFileSync(join(root, "audit_reports", `UI-REVIEW-${code}.md`), lines.join("\n"));
  console.log(`${code}: ${source.length} rows, ${missing.length} not translated`);
}
