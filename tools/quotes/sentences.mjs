/** Reads a Project Gutenberg text and returns its sentences, exactly as written, with no header, footer or verse numbers. */

export function body(raw) {
  const start = raw.search(/\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG[^\n]*\n/);
  const end = raw.search(/\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG/);
  const from = start >= 0 ? raw.indexOf("\n", start) + 1 : 0;
  return raw.slice(from, end > from ? end : undefined).replace(/\r/g, "");
}

/** Paragraph breaks stay as a marker so a sentence never runs across two paragraphs. */
const BREAK = "\u0001";

export function sentences(raw) {
  let t = body(raw)
    .replace(/\n{2,}/g, ` ${BREAK} `)
    .replace(/\n/g, " ")
    .replace(/\[[^\]]{0,40}\]/g, " ") // footnote marks and notes in brackets
    .replace(/\b\d{1,3}:\d{1,3}\s/g, " ") // Bible verse numbers
    .replace(/\s+/g, " ");
  const out = [];
  // split after . ! ? (and a closing quote) that is followed by a capital letter or a paragraph break
  const parts = t.split(new RegExp(`(?<=[.!?]["”’']?)\\s+(?=[A-Z“"‘']|${BREAK})|\\s*${BREAK}\\s*`));
  for (const p of parts) {
    const s = p.replace(new RegExp(BREAK, "g"), "").trim();
    if (s) out.push(s);
  }
  return out;
}

export const norm = (s) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
