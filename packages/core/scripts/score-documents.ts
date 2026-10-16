/**
 * Score the document readers against real documents.
 *
 *   pnpm --filter @financer/api exec tsx ../../packages/core/scripts/score-documents.ts <folder>
 *
 * The folder holds pairs: `anything.txt` (the text the reader produced; the Scan page has a "Copy text" button) and
 * `anything.expected.json`, for example:
 *
 *   { "kind": "receipt", "merchant": "D MART", "date": "2026-10-03", "totalMinor": 88800, "taxMinor": 3378 }
 *
 * Fields that are absent are not scored. Every miss is printed with what was read, so it can become a fixture and a fix.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { documentFromText, understandDocument } from "../src/index.js";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: score-documents.ts <folder>");
  process.exit(2);
}

type Expected = Record<string, string | number | boolean>;
const names = readdirSync(dir)
  .filter((f) => f.endsWith(".txt"))
  .sort();
let fields = 0;
let right = 0;
let kinds = 0;
let kindRight = 0;

for (const name of names) {
  const base = name.replace(/\.txt$/, "");
  let expected: Expected;
  try {
    expected = JSON.parse(readFileSync(join(dir, `${base}.expected.json`), "utf8")) as Expected;
  } catch {
    console.warn(`skip ${base}: no ${base}.expected.json`);
    continue;
  }
  const u = understandDocument(documentFromText(readFileSync(join(dir, name), "utf8")), {
    today: new Date().toISOString().slice(0, 10),
  });
  const misses: string[] = [];
  if (expected.kind !== undefined) {
    kinds++;
    if (u.classification.kind === expected.kind) kindRight++;
    else misses.push(`kind: read ${u.classification.kind}, expected ${expected.kind}`);
  }
  const data = (u.extracted.data ?? {}) as Record<string, unknown>;
  const read = (k: string): unknown => {
    const key =
      (
        { totalMinor: "total", taxMinor: "tax", amountMinor: "amountDue", merchant: "merchant" } as Record<
          string,
          string
        >
      )[k] ?? k.replace(/Minor$/, "Minor");
    const v = data[key] ?? data[k];
    if (k === "itemCount") return Array.isArray(data.items) ? data.items.length : undefined;
    if (k === "tally") return (data.tally as { status?: string } | undefined)?.status;
    const f = v as { value?: unknown } | null | undefined;
    const raw = f && typeof f === "object" && "value" in f ? f.value : v;
    return typeof raw === "bigint" ? Number(raw) : raw;
  };
  for (const [k, want] of Object.entries(expected)) {
    if (k === "kind") continue;
    fields++;
    const got = read(k);
    if (got === want) right++;
    else misses.push(`${k}: read ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
  }
  console.log(`${misses.length === 0 ? "ok  " : "MISS"} ${base}`);
  for (const m of misses) console.log(`       ${m}`);
}
console.log(
  `\n${names.length} documents. Kind right: ${kindRight}/${kinds}. Fields right: ${right}/${fields}${fields ? ` (${Math.round((right / fields) * 100)}%)` : ""}`,
);
