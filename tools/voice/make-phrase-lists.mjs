// Writes the readable recording lists (docs/voice-recording/phrases-<lang>.md) from docs/voice-recording/phrases.json.
// Run after editing the JSON:  node tools/voice/make-phrase-lists.mjs
// Every fourth sentence is marked M: measure only. It is read and scored, and never used for training.
// The rest are T (training). Spontaneous answers are S. apps/api/test/voice-phrases.test.ts checks the output.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PHRASES_PATH = join(root, "docs", "voice-recording", "phrases.json");
export const listPath = (lang) => join(root, "docs", "voice-recording", `phrases-${lang}.md`);

/** The item text, and the note if the item is an object ({ text, note }). */
const textOf = (item) => (typeof item === "string" ? { text: item, note: "" } : { text: item.text, note: item.note });

export function render(data, lang) {
  const language = data.languages[lang];
  if (!language) throw new Error(`no language ${lang}`);
  const out = [];
  out.push(`# Recording list: ${language.name}`);
  out.push("");
  out.push(data.note);
  out.push("");
  out.push("How to read: say each line as you would say it to the assistant. Read the Use column as follows.");
  out.push("");
  out.push("- **T**: for training the speech models");
  out.push("- **M**: for measuring only. Read and scored; never used for training");
  out.push("- **S**: spontaneous. Do not read. Answer the question in your own words");
  out.push("");
  let n = 0;
  let total = 0;
  for (const cat of data.categories) {
    const list = language.items[cat.id] ?? [];
    out.push(`## ${cat.title}`);
    out.push("");
    out.push("| ID | Use | Say this | Note |");
    out.push("|---|---|---|---|");
    list.forEach((item, i) => {
      n++;
      total++;
      const { text, note } = textOf(item);
      const use = i % 4 === 3 ? "M" : "T";
      out.push(`| ${lang.toUpperCase()}-${String(n).padStart(3, "0")} | ${use} | ${text} | ${note} |`);
    });
    out.push("");
  }
  out.push("## Spontaneous answers (do not read)");
  out.push("");
  out.push("| ID | Use | Question: answer in your own words | Note |");
  out.push("|---|---|---|---|");
  language.spontaneous.forEach((q, i) => {
    out.push(`| ${lang.toUpperCase()}-S${String(i + 1).padStart(2, "0")} | S | ${q} | |`);
  });
  out.push("");
  out.push(`Total: ${total} read lines, ${language.spontaneous.length} spontaneous prompts.`);
  out.push("");
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const data = JSON.parse(readFileSync(PHRASES_PATH, "utf8"));
  for (const lang of Object.keys(data.languages)) {
    writeFileSync(listPath(lang), render(data, lang));
    console.log(`wrote ${listPath(lang)}`);
  }
}
