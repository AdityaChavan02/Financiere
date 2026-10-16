/**
 * What an OCR engine hands back, and how it becomes lines a person would read. The engine finds pieces of text
 * with positions; a receipt is a table, so pieces on the same row are joined (keeping the columns) and rows are
 * read top to bottom.
 */
export interface OcrBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One piece of text the engine found and read, with where it is on the image and how sure the engine was (0 to 1). */
export interface OcrFragment {
  text: string;
  box: OcrBox;
  confidence: number;
}

export interface OcrLine {
  index: number;
  /** the whole row, columns joined by one space */
  text: string;
  /** the row split into its columns, left to right */
  cells: string[];
  box: OcrBox;
  confidence: number;
}

export interface OcrDocument {
  width: number;
  height: number;
  lines: OcrLine[];
  /** all lines joined by newlines */
  text: string;
  avgConfidence: number;
}

const median = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

/** Pieces of text to rows. Rows are clustered by vertical centre; each row's pieces are read left to right. */
export function assembleLines(fragments: readonly OcrFragment[], width: number, height: number): OcrDocument {
  const frags = fragments.filter((f) => f.text.trim() !== "");
  const medH = median(frags.map((f) => f.box.h)) || 1;
  const sorted = [...frags].sort((a, b) => a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2));
  const rows: { yc: number; h: number; items: OcrFragment[] }[] = [];
  for (const f of sorted) {
    const yc = f.box.y + f.box.h / 2;
    const row = rows[rows.length - 1];
    // the same row when the centres are within about half a line of each other
    if (row && Math.abs(yc - row.yc) <= Math.max(0.55 * Math.min(f.box.h, row.h), 0.35 * medH)) {
      row.items.push(f);
      row.yc = (row.yc * (row.items.length - 1) + yc) / row.items.length;
      row.h = Math.max(row.h, f.box.h);
    } else rows.push({ yc, h: f.box.h, items: [f] });
  }
  const lines: OcrLine[] = rows.map((r, index) => {
    const items = [...r.items].sort((a, b) => a.box.x - b.box.x);
    const x0 = Math.min(...items.map((i) => i.box.x));
    const y0 = Math.min(...items.map((i) => i.box.y));
    const x1 = Math.max(...items.map((i) => i.box.x + i.box.w));
    const y1 = Math.max(...items.map((i) => i.box.y + i.box.h));
    const cells = items.map((i) => i.text.trim());
    return {
      index,
      text: cells.join(" "),
      cells,
      box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
      confidence: items.reduce((s, i) => s + i.confidence, 0) / items.length,
    };
  });
  return finish(lines, width, height);
}

/** A document from plain text (a PDF's text layer, pasted text, a test): one line per row, columns split on wide gaps. */
export function documentFromText(text: string): OcrDocument {
  const lines: OcrLine[] = text
    .replace(/\r/g, "")
    .split("\n")
    .map((raw) => raw.replace(/\t/g, "   "))
    .filter((raw) => raw.trim() !== "")
    .map((raw, index) => {
      const cells = raw
        .trim()
        .split(/\s{3,}/)
        .map((c) => c.trim())
        .filter(Boolean);
      return {
        index,
        text: cells.join(" "),
        cells,
        box: { x: 0, y: index * 20, w: raw.length * 8, h: 18 },
        confidence: 1,
      };
    });
  return finish(lines, 0, lines.length * 20);
}

function finish(lines: OcrLine[], width: number, height: number): OcrDocument {
  const avg = lines.length ? lines.reduce((s, l) => s + l.confidence, 0) / lines.length : 0;
  return { width, height, lines, text: lines.map((l) => l.text).join("\n"), avgConfidence: avg };
}
