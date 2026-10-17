import * as XLSX from "@e965/xlsx";
import Papa from "papaparse";
import { badRequest } from "./errors.js";

export const MAX_ROWS = 20_000;
const MAX_COLUMNS = 60;
type Cell = string | number | null;

export function isSpreadsheetFile(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 4);
  return (
    (head[0] === 0x50 && head[1] === 0x4b) ||
    (head[0] === 0xd0 && head[1] === 0xcf) ||
    /^\s*(?:<!doctype\s+html|<html|<table)\b/i.test(buffer.toString("utf8", 0, 512).replace(/^\uFEFF/, ""))
  );
}

/** Reads modern XLSX, legacy BIFF XLS, and HTML-table spreadsheets emitted by some banks as .xls. */
export function readXlsx(buffer: Buffer): { sheetNames: string[]; table: Cell[][] } {
  const text = buffer.toString("utf8");
  const isHtml = /^\s*(?:<!doctype\s+html|<html|<table)\b/i.test(text.replace(/^\uFEFF/, ""));
  const wb = XLSX.read(isHtml ? text : buffer, {
    type: isHtml ? "string" : "buffer",
    cellDates: true,
    cellFormula: false,
    cellHTML: false,
  });
  const firstName = wb.SheetNames[0];
  const first = firstName ? wb.Sheets[firstName] : undefined;
  if (!first) throw badRequest("The spreadsheet has no sheets");
  const ref = first["!ref"];
  if (!ref) return { sheetNames: wb.SheetNames, table: [] };
  const range = XLSX.utils.decode_range(ref);
  range.s.r = 0;
  range.s.c = 0;
  range.e.r = Math.min(range.e.r, MAX_ROWS - 1);
  range.e.c = Math.min(range.e.c, MAX_COLUMNS - 1);
  const raw = XLSX.utils.sheet_to_json<unknown[]>(first, {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true,
    range,
  });
  const table: Cell[][] = raw.map((row) =>
    row.map((value) => {
      if (value === null || value === undefined) return null;
      if (value instanceof Date)
        return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
      if (typeof value === "string" || typeof value === "number") return value;
      return String(value);
    }),
  );
  return { sheetNames: wb.SheetNames, table };
}

export function readCsv(buffer: Buffer): { sheetNames: string[]; table: Cell[][] } {
  let text = buffer.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const parsed = Papa.parse<string[]>(text, {
    skipEmptyLines: false,
    delimitersToGuess: [",", ";", "\t", "|"],
  });
  const table: Cell[][] = parsed.data.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLUMNS));
  return { sheetNames: ["CSV"], table };
}
