/**
 * Flowcharts for the user guide, drawn as inline SVG so the guide is one self-contained file that prints well.
 *
 * A chart is a list of rows, top to bottom; each row holds one to four boxes, centred. Arrows join boxes in
 * consecutive rows (or any two rows) with right-angled lines. Box kinds carry meaning, the same in every chart:
 *   source   where a figure comes from (what you enter or import)          warm grey
 *   step     what the app does                                            white, ink outline
 *   rule     a rule or a choice that decides something                    amber
 *   result   what you see on a screen                                     green
 */
const C = {
  ink: "#171715",
  muted: "#5a5a54",
  line: "#9a9a92",
  source: { fill: "#f1f1ec", stroke: "#c9c9c0", text: "#171715" },
  step: { fill: "#ffffff", stroke: "#171715", text: "#171715" },
  rule: { fill: "#fbf3db", stroke: "#b7791f", text: "#5c3d06" },
  result: { fill: "#e3f1ea", stroke: "#0b7a57", text: "#064e37" },
};

const FONT = 13;
const LINE = 17;
const PAD_X = 12;
const PAD_Y = 10;
const CHAR = 6.7; // average width of a character at 13px in Segoe UI

function wrap(text, width) {
  const max = Math.max(8, Math.floor((width - PAD_X * 2) / CHAR));
  const out = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if (line && `${line} ${word}`.length > max) {
        out.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * @param {{ title: string, rows: { id: string, text: string, kind?: string, w?: number }[][],
 *           edges: [string, string, string?][], width?: number, bands?: { row: number, label: string }[] }} spec
 */
export function flow(spec) {
  const width = spec.width ?? 760;
  const gapX = 18;
  const gapY = 40;
  const bandW = spec.bands ? 118 : 0;
  const inner = width - bandW;
  const boxes = new Map();
  let y = 8;
  const rowTops = [];
  spec.rows.forEach((row, ri) => {
    const n = row.length;
    const each = Math.min(spec.boxMax ?? 250, (inner - gapX * (n - 1) - 8) / n);
    const widths = row.map((b) => b.w ?? each);
    const total = widths.reduce((s, w) => s + w, 0) + gapX * (n - 1);
    let x = bandW + (inner - total) / 2;
    const lines = row.map((b, i) => wrap(b.text, widths[i]));
    const h = Math.max(...lines.map((l) => l.length)) * LINE + PAD_Y * 2;
    rowTops.push({ y, h });
    row.forEach((b, i) => {
      boxes.set(b.id, { ...b, x, y, w: widths[i], h, lines: lines[i], row: ri });
      x += widths[i] + gapX;
    });
    y += h + gapY;
  });
  const height = y - gapY + 10;

  const parts = [];
  // bands: a label to the left of a group of rows, with a faint rule
  for (const [i, band] of (spec.bands ?? []).entries()) {
    const top = rowTops[band.row];
    const next = spec.bands[i + 1] ? rowTops[spec.bands[i + 1].row] : null;
    const bottom = next ? next.y - gapY / 2 : height - 4;
    const t = top.y - (band.row === 0 ? 4 : gapY / 2);
    parts.push(
      `<rect x="0" y="${t}" width="${width}" height="${bottom - t}" fill="${i % 2 ? "#ffffff" : "#f7f7f3"}" rx="8"/>`,
      `<text x="12" y="${t + 22}" font-size="11" font-weight="600" letter-spacing="0.06em" fill="${C.muted}">${esc(band.label.toUpperCase())}</text>`,
    );
  }
  // each arrow that turns crosses the gap above its target on a level of its own (one per source), so two
  // arrows never share a horizontal line and look joined when they are not
  const levels = new Map(); // gap index -> ordered source ids
  for (const [from, to] of spec.edges ?? []) {
    const a = boxes.get(from);
    const b = boxes.get(to);
    if (!a || !b || a.row === b.row) continue;
    const gap = b.row > a.row ? b.row : b.row + 1;
    const list = levels.get(gap) ?? [];
    if (!list.includes(from)) list.push(from);
    levels.set(gap, list);
  }
  const levelY = (from, b, down) => {
    const gap = down ? b.row : b.row + 1;
    const list = levels.get(gap) ?? [from];
    const k = list.indexOf(from);
    const top = rowTops[gap - 1].y + rowTops[gap - 1].h;
    return top + ((k + 1) * gapY) / (list.length + 1);
  };
  // in band mode the bands are joined by one arrow each, not box by box
  if (spec.bandArrows) {
    for (let r = 1; r < rowTops.length; r++) {
      const y1 = rowTops[r - 1].y + rowTops[r - 1].h + 4;
      const y2 = rowTops[r].y - 4;
      const x = bandW + inner / 2;
      parts.push(
        `<path d="M${x},${y1} L${x},${y2}" stroke="${C.ink}" stroke-width="2" marker-end="url(#arrow-ink)"/>`,
      );
    }
  }
  // arrows first, so boxes sit on top of them
  for (const [from, to, label] of spec.edges ?? []) {
    const a = boxes.get(from);
    const b = boxes.get(to);
    if (!a || !b) throw new Error(`flow "${spec.title}": unknown box ${!a ? from : to}`);
    let d;
    let lx;
    let ly;
    if (a.row === b.row) {
      const left = a.x < b.x;
      const x1 = left ? a.x + a.w : a.x;
      const x2 = left ? b.x : b.x + b.w;
      const yy = a.y + a.h / 2;
      d = `M${x1},${yy} L${x2},${yy}`;
      lx = (x1 + x2) / 2;
      ly = yy - 6;
    } else {
      const down = b.row > a.row;
      const x1 = a.x + a.w / 2;
      const y1 = down ? a.y + a.h : a.y;
      const x2 = b.x + b.w / 2;
      const y2 = down ? b.y : b.y + b.h;
      const mid = levelY(from, b, down);
      d =
        Math.abs(x1 - x2) < 1
          ? `M${x1},${y1} L${x2},${y2}`
          : `M${x1},${y1} L${x1},${mid} L${x2},${mid} L${x2},${y2}`;
      lx = x2 + 6;
      ly = mid - 5;
    }
    parts.push(`<path d="${d}" fill="none" stroke="${C.line}" stroke-width="1.4" marker-end="url(#arrow)"/>`);
    if (label)
      parts.push(
        `<text x="${lx}" y="${ly}" font-size="11" fill="${C.muted}" ${a.row === b.row ? 'text-anchor="middle"' : ""}>${esc(label)}</text>`,
      );
  }
  for (const b of boxes.values()) {
    const k = C[b.kind ?? "step"];
    parts.push(
      `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${b.kind === "rule" ? 4 : 8}" fill="${k.fill}" stroke="${k.stroke}" stroke-width="${b.kind === "step" || !b.kind ? 1.4 : 1.2}"/>`,
    );
    const top = b.y + (b.h - b.lines.length * LINE) / 2 + FONT;
    for (const [i, l] of b.lines.entries())
      parts.push(
        `<text x="${b.x + b.w / 2}" y="${top + i * LINE - 2}" text-anchor="middle" font-size="${FONT}" fill="${k.text}">${esc(l)}</text>`,
      );
  }
  return `<figure class="flow"><svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(spec.title)}" font-family="'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif">
<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.line}"/></marker><marker id="arrow-ink" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.ink}"/></marker></defs>
${parts.join("\n")}
</svg><figcaption>${esc(spec.title)}</figcaption></figure>`;
}
