import * as XLSX from "@e965/xlsx";
import { cleanStatementTable, excelSerialToIso, findHeaderRow, inferLayout, parseDate } from "@financer/core";
import Papa from "papaparse";
import { badRequest } from "./errors.js";

export const MAX_ROWS = 20_000;
const MAX_COLUMNS = 60;
type Cell = string | number | null;

/** What a reader hands back. Nothing is cut silently: `truncated` and `notes` say what was left out or changed. */
export interface SheetRead {
  sheetNames: string[];
  table: Cell[][];
  /** The sheet the table came from (spreadsheets only). */
  sheetName?: string;
  truncated: boolean;
  /** Rows the file holds, before the cap. */
  totalRows: number;
  /** Plain-language things worth telling the person: other sheets, repaired cells, a cut. */
  notes: string[];
}

const PASSWORD_MESSAGE =
  "This spreadsheet is password-protected, so it cannot be read. Open it in Excel, remove the password " +
  "(File, Info, Protect Workbook, Encrypt with Password, then clear it), save, and upload it again.";

const HTML_START = /^\s*(?:<!doctype\s+html|<html|<table)\b/i;

export function isSpreadsheetFile(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 4);
  return (
    (head[0] === 0x50 && head[1] === 0x4b) ||
    (head[0] === 0xd0 && head[1] === 0xcf) ||
    HTML_START.test(buffer.toString("utf8", 0, 512).replace(/^﻿/, ""))
  );
}

// ---------------------------------------------------------------------------------------------------- text

/** Decodes bytes to text: a byte-order mark decides, then UTF-16 without one, then UTF-8, else Windows-1252. */
export function decodeBytes(buffer: Buffer): { text: string; encoding: string } {
  const b = buffer;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf)
    return { text: new TextDecoder("utf-8").decode(b.subarray(3)), encoding: "UTF-8" };
  if (b[0] === 0xff && b[1] === 0xfe)
    return { text: new TextDecoder("utf-16le").decode(b.subarray(2)), encoding: "UTF-16" };
  if (b[0] === 0xfe && b[1] === 0xff)
    return { text: new TextDecoder("utf-16be").decode(b.subarray(2)), encoding: "UTF-16" };
  // UTF-16 without a mark: plain text is mostly ASCII, so one byte of each pair is zero
  const n = Math.min(b.length, 400) & ~1;
  if (n >= 8) {
    let even = 0;
    let odd = 0;
    for (let i = 0; i < n; i += 2) {
      if (b[i] === 0) even++;
      if (b[i + 1] === 0) odd++;
    }
    const pairs = n / 2;
    if (odd / pairs > 0.3 && even / pairs < 0.05)
      return { text: new TextDecoder("utf-16le").decode(b), encoding: "UTF-16" };
    if (even / pairs > 0.3 && odd / pairs < 0.05)
      return { text: new TextDecoder("utf-16be").decode(b), encoding: "UTF-16" };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), encoding: "UTF-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(b), encoding: "Windows-1252" };
  }
}

/** One cell's text, tidied: no stray line breaks or hard spaces, and the `="0012"` wrapper Excel uses to keep text. */
function tidyText(raw: string): string {
  let s = raw
    .replace(/ |​|﻿/g, " ")
    .replace(/\s*[\r\n]+\s*/g, " ")
    .trim();
  const wrapped = /^="(.*)"$/.exec(s);
  if (wrapped) s = (wrapped[1] as string).replace(/""/g, '"');
  return s;
}

// ------------------------------------------------------------------------------------------------------ csv

const DELIMITERS = [",", ";", "\t", "|"] as const;

/** The delimiter that splits the most lines into the same number of cells (two or more). */
function sniffDelimiter(text: string): string {
  const sample = text.length > 200_000 ? text.slice(0, 200_000) : text;
  let best = ",";
  let bestRows = 0;
  let bestWidth = 0;
  for (const delimiter of DELIMITERS) {
    const parsed = Papa.parse<string[]>(sample, { delimiter, preview: 150, skipEmptyLines: true });
    const histogram = new Map<number, number>();
    for (const row of parsed.data)
      if (row.length >= 2) histogram.set(row.length, (histogram.get(row.length) ?? 0) + 1);
    let rows = 0;
    let width = 0;
    for (const [w, count] of histogram)
      if (count > rows || (count === rows && w > width)) {
        rows = count;
        width = w;
      }
    if (rows > bestRows || (rows === bestRows && rows > 0 && width > bestWidth)) {
      best = delimiter;
      bestRows = rows;
      bestWidth = width;
    }
  }
  return best;
}

/** Reads a delimited text statement: any common encoding and delimiter, quoted cells, ragged and blank lines. */
export function readCsv(buffer: Buffer): SheetRead {
  const notes: string[] = [];
  const decoded = decodeBytes(buffer);
  let text = decoded.text;
  if (decoded.encoding !== "UTF-8") notes.push(`The file was read as ${decoded.encoding} text.`);

  // Excel writes "sep=;" on its own first line to name the delimiter
  let delimiter: string | undefined;
  const sep = /^\s*sep=(.)[ \t]*\r?\n/i.exec(text);
  if (sep) {
    delimiter = sep[1];
    text = text.slice(sep[0].length);
  }
  delimiter ??= sniffDelimiter(text);

  let parsed = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: false });
  let rows = parsed.data;
  if (parsed.errors.some((e) => e.code === "MissingQuotes")) {
    // a stray quotation mark (5" pipe) would swallow the rest of the file into one cell: read line by line instead
    parsed = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: false, quoteChar: "\u0001" });
    rows = parsed.data.map((r) =>
      r.map((cell) => {
        const quoted = /^\s*"(.*)"\s*$/.exec(cell);
        return quoted ? (quoted[1] as string).replace(/""/g, '"') : cell;
      }),
    );
    notes.push("Some quotation marks in the file did not pair up, so each line was read on its own.");
  }

  let last = rows.length - 1;
  while (last >= 0 && (rows[last] as string[]).every((c) => tidyText(c) === "")) last--;
  const totalRows = last + 1;
  const truncated = totalRows > MAX_ROWS;
  if (truncated) notes.push(`The file has ${totalRows} rows; only the first ${MAX_ROWS} were read.`);

  let wide = 0;
  const table: Cell[][] = rows.slice(0, Math.min(totalRows, MAX_ROWS)).map((r) => {
    if (r.length > MAX_COLUMNS) wide++;
    return r.slice(0, MAX_COLUMNS).map(tidyText);
  });
  if (wide > 0) notes.push(`${wide} rows had more than ${MAX_COLUMNS} columns; the extra columns were left out.`);
  return { sheetNames: ["CSV"], table, truncated, totalRows, notes };
}

// ------------------------------------------------------------------------------------------- spreadsheets

function looksEncrypted(buffer: Buffer): boolean {
  if (buffer[0] !== 0xd0 || buffer[1] !== 0xcf) return false;
  return (
    buffer.includes(Buffer.from("EncryptedPackage", "utf16le")) ||
    buffer.includes(Buffer.from("StrongEncryptionDataSpace", "utf16le"))
  );
}

const tidyNumber = (v: number): number => (Number.isInteger(v) ? v : Number(v.toPrecision(15)));

function isoOf(serial: number, date1904: boolean): string | null {
  return excelSerialToIso(date1904 ? serial + 1462 : serial);
}

/** A cell's value. Dates come from the cell's number format and the serial, never through a JS Date and its time zone. */
function cellValue(cell: XLSX.CellObject, date1904: boolean, counts: { errors: number }): Cell {
  switch (cell.t) {
    case "n": {
      const v = cell.v as number;
      if (!Number.isFinite(v)) return null;
      if (typeof cell.z === "string" && v >= 1 && XLSX.SSF.is_date(cell.z)) {
        const iso = isoOf(v, date1904);
        if (iso) return iso;
      }
      return tidyNumber(v);
    }
    case "d": {
      const d = cell.v as Date;
      if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
    case "s": {
      const t = tidyText(String(cell.v ?? ""));
      return t === "" ? null : t;
    }
    case "b":
      return cell.v ? "TRUE" : "FALSE";
    case "e":
      counts.errors++;
      return null;
    default:
      return null;
  }
}

interface SheetTable {
  table: Cell[][];
  totalRows: number;
  notes: string[];
}

function sheetTable(sheet: XLSX.WorkSheet, date1904: boolean): SheetTable {
  const notes: string[] = [];
  const counts = { errors: 0 };
  const rows: Cell[][] = [];
  let maxRow = -1;
  let maxCol = -1;
  let formulasWithoutResult = 0;
  let wide = false;
  for (const address of Object.keys(sheet)) {
    if (address.charCodeAt(0) === 33) continue; // "!ref", "!merges" and the like
    const cell = sheet[address] as XLSX.CellObject | undefined;
    if (!cell) continue;
    const { r, c } = XLSX.utils.decode_cell(address);
    const value = cellValue(cell, date1904, counts);
    if (value === null) {
      if (cell.f && cell.v === undefined) formulasWithoutResult++;
      continue;
    }
    if (r > maxRow) maxRow = r;
    if (c >= MAX_COLUMNS) {
      wide = true;
      continue;
    }
    if (c > maxCol) maxCol = c;
    if (r >= MAX_ROWS) continue;
    const row = rows[r] ?? [];
    row[c] = value;
    rows[r] = row;
  }
  const totalRows = maxRow + 1;
  const height = Math.min(totalRows, MAX_ROWS);
  const width = maxCol + 1;

  // a date merged down several rows (one per day) belongs to every row it spans; amounts and text are left alone
  for (const m of sheet["!merges"] ?? []) {
    if (m.e.r <= m.s.r || m.s.c >= MAX_COLUMNS) continue;
    const top = rows[m.s.r]?.[m.s.c];
    if (typeof top !== "string" || parseDate(top) === null) continue;
    for (let r = m.s.r + 1; r <= Math.min(m.e.r, height - 1); r++)
      for (let c = m.s.c; c <= Math.min(m.e.c, width - 1); c++) {
        const row = rows[r] ?? [];
        row[c] ??= top;
        rows[r] = row;
      }
  }

  const table: Cell[][] = [];
  for (let r = 0; r < height; r++) {
    const row = rows[r] ?? [];
    const out: Cell[] = [];
    for (let c = 0; c < width; c++) out.push(row[c] ?? null);
    table.push(out);
  }
  if (formulasWithoutResult > 0)
    notes.push(
      `${formulasWithoutResult} cells hold formulas with no stored result and were left blank. Open the file in Excel and save it to store the results.`,
    );
  if (counts.errors > 0) notes.push(`${counts.errors} cells showed an Excel error (such as #N/A) and were left blank.`);
  if (wide) notes.push(`The sheet has more than ${MAX_COLUMNS} columns; the extra columns were left out.`);
  if (totalRows > MAX_ROWS) notes.push(`The sheet has ${totalRows} rows; only the first ${MAX_ROWS} were read.`);
  return { table, totalRows, notes };
}

/** How much a table looks like a statement: 3 proven by its balances, 2 a layout found, 1 a heading row only. */
function statementTier(table: Cell[][]): number {
  if (table.length === 0) return 0;
  let layout: ReturnType<typeof inferLayout> = null;
  try {
    layout = inferLayout(cleanStatementTable(table));
  } catch {
    layout = null;
  }
  if (layout) return layout.basis === "arithmetic" && layout.fit >= 0.9 ? 3 : 2;
  return findHeaderRow(table) !== null ? 1 : 0;
}

function readFailure(err: unknown): never {
  const message = err instanceof Error ? err.message : String(err);
  if (/password|encrypt/i.test(message)) throw badRequest(PASSWORD_MESSAGE);
  throw badRequest(
    "That spreadsheet could not be opened. It may be damaged; try opening it in Excel and saving it again as .xlsx or .csv.",
  );
}

/**
 * Reads modern XLSX, legacy BIFF XLS, and HTML-table spreadsheets emitted by some banks as .xls. Of several sheets it
 * takes the one that looks most like a statement (a visible sheet over a hidden one), and says which others did too.
 */
export function readXlsx(buffer: Buffer): SheetRead {
  if (looksEncrypted(buffer)) throw badRequest(PASSWORD_MESSAGE);
  const decoded = HTML_START.test(buffer.toString("utf8", 0, 512).replace(/^﻿/, ""))
    ? decodeBytes(buffer)
    : null;
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(decoded ? decoded.text : buffer, {
      type: decoded ? "string" : "buffer",
      cellDates: false,
      cellNF: true,
      cellFormula: true,
      cellHTML: false,
      cellText: false,
      raw: decoded !== null, // an HTML table is all text: keep reference numbers and dates exactly as printed
    });
  } catch (err) {
    return readFailure(err);
  }
  if (wb.SheetNames.length === 0) throw badRequest("The spreadsheet has no sheets");
  const date1904 = !!wb.Workbook?.WBProps?.date1904;

  const sheets = wb.SheetNames.map((name, index) => {
    const sheet = wb.Sheets[name];
    const read = sheet ? sheetTable(sheet, date1904) : { table: [], totalRows: 0, notes: [] };
    const hidden = (wb.Workbook?.Sheets?.[index]?.Hidden ?? 0) !== 0;
    return { name, index, hidden, ...read, tier: statementTier(read.table) };
  });

  const ranked = [...sheets].sort(
    (a, b) =>
      b.tier - a.tier ||
      Number(a.hidden) - Number(b.hidden) ||
      (b.tier >= 2 ? b.totalRows - a.totalRows : 0) ||
      a.index - b.index,
  );
  let chosen = ranked[0] as (typeof sheets)[number];
  // with no statement-like sheet at all, the first sheet that is shown and not empty, as before
  if (chosen.tier === 0) chosen = sheets.find((s) => !s.hidden && s.table.length > 0) ?? (sheets[0] as typeof chosen);

  const notes = [...chosen.notes];
  if (decoded && decoded.encoding !== "UTF-8") notes.unshift(`The file was read as ${decoded.encoding} text.`);
  const others = sheets.filter((s) => s !== chosen && s.tier >= 2).map((s) => `"${s.name}"`);
  if (chosen.tier >= 2 && others.length > 0)
    notes.push(
      `The workbook has other sheets that also look like statements (${others.join(", ")}); only "${chosen.name}" was read.`,
    );
  if (chosen.hidden) notes.push(`The statement was on a hidden sheet, "${chosen.name}".`);

  return {
    sheetNames: wb.SheetNames,
    table: chosen.table,
    sheetName: chosen.name,
    truncated: chosen.totalRows > MAX_ROWS,
    totalRows: chosen.totalRows,
    notes,
  };
}
