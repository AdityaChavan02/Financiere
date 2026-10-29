/**
 * The parsing benchmark (plan v6, R0). Generated statements are written as REAL files in several formats and encodings,
 * read back through the same readers the app uses (spreadsheet.ts, then the analyser), and scored against the ledger
 * each one was made from. A reader or library is replaced only if it scores higher here.
 *
 * Two numbers per format: exact (every row's date, amount and description came back right) and proven (the balance
 * column added up and the statement could be committed). Set BENCH_REPORT=1 to print the table.
 */
import * as XLSX from "@e965/xlsx";
import { analyzeStatement } from "@financer/core";
import { describe, expect, it } from "vitest";
import {
  chance,
  int,
  type Ledger,
  makeLedger,
  type Rendered,
  randomStyle,
  render,
  rng,
  type Style,
} from "../../../packages/core/src/importing.generator.js";
import { isSpreadsheetFile, readCsv, readXlsx } from "../src/spreadsheet.js";

type Cell = string | number | null | undefined;
type Table = Cell[][];

const csvCell = (c: Cell, sep: string) => {
  const t = c === null || c === undefined ? "" : String(c);
  return t.includes(sep) || t.includes('"') || t.includes("\n") ? `"${t.replace(/"/g, '""')}"` : t;
};
const toCsv = (t: Table, sep: string) => t.map((r) => r.map((c) => csvCell(c, sep)).join(sep)).join("\r\n");
const sheet = (t: Table, bookType: XLSX.BookType) => {
  const ws = XLSX.utils.aoa_to_sheet(t);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Statement");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType }) as Uint8Array);
};

/** The hostile details real exports carry. Each takes a table and returns one that means the same thing. */
const NBSP = String.fromCharCode(0xa0);
const MINUS = String.fromCharCode(0x2212);
const mapCells = (t: Table, fn: (c: string) => string): Table => t.map((r) => r.map((c) => (typeof c === "string" ? fn(c) : c)));
const paddedCells = (t: Table) => mapCells(t, (c) => (c === "" ? c : `  ${c}  `));
const nbspAmounts = (t: Table) =>
  mapCells(t, (c) => (/\d[,.]\d/.test(c) && !/\d{1,4}[-/ ]\w{2,3}[-/ ]\d/.test(c) ? `${NBSP}${c}${NBSP}` : c));
const unicodeMinus = (t: Table) => mapCells(t, (c) => (/^-[\d₹]/.test(c) ? `${MINUS}${c.slice(1)}` : c));
/** a workbook whose first sheet is a cover page, with the statement on the second */
const coverSheet = (t: Table, bookType: XLSX.BookType) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Welcome to your statement"], ["Terms and conditions apply"], ["Page 1"]]), "Cover");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t), "Statement");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType }) as Uint8Array);
};

interface Format {
  name: string;
  /** a spreadsheet date serial only survives in a real spreadsheet; text files carry text */
  skipSerialDates: boolean;
  write: (t: Table) => Buffer;
}

const FORMATS: Format[] = [
  { name: "xlsx", skipSerialDates: false, write: (t) => sheet(t, "xlsx") },
  { name: "xls (BIFF8)", skipSerialDates: false, write: (t) => sheet(t, "biff8") },
  { name: "xls (HTML table)", skipSerialDates: true, write: (t) => sheet(t, "html") },
  { name: "csv comma, UTF-8", skipSerialDates: true, write: (t) => Buffer.from(toCsv(t, ",")) },
  { name: "csv comma, UTF-8 with BOM", skipSerialDates: true, write: (t) => Buffer.from(`﻿${toCsv(t, ",")}`) },
  { name: "csv semicolon, UTF-8", skipSerialDates: true, write: (t) => Buffer.from(toCsv(t, ";")) },
  { name: "csv tab, UTF-8", skipSerialDates: true, write: (t) => Buffer.from(toCsv(t, "\t")) },
  {
    name: "csv comma, UTF-16 LE with BOM",
    skipSerialDates: true,
    write: (t) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(toCsv(t, ","), "utf16le")]),
  },
  { name: "xlsx, padded cells", skipSerialDates: false, write: (t) => sheet(paddedCells(t), "xlsx") },
  { name: "xlsx, non-breaking spaces in amounts", skipSerialDates: false, write: (t) => sheet(nbspAmounts(t), "xlsx") },
  { name: "xlsx, Unicode minus sign", skipSerialDates: false, write: (t) => sheet(unicodeMinus(t), "xlsx") },
  { name: "xls (BIFF8), cover sheet first", skipSerialDates: false, write: (t) => coverSheet(t, "biff8") },
  { name: "xlsx, cover sheet first", skipSerialDates: false, write: (t) => coverSheet(t, "xlsx") },
  { name: "csv, padded cells", skipSerialDates: true, write: (t) => Buffer.from(toCsv(paddedCells(t), ",")) },
  { name: "csv, Unicode minus sign", skipSerialDates: true, write: (t) => Buffer.from(toCsv(unicodeMinus(t), ",")) },
  { name: "csv, non-breaking spaces in amounts", skipSerialDates: true, write: (t) => Buffer.from(toCsv(nbspAmounts(t), ",")) },
];

const COUNT = 60;

function build(i: number): { ledger: Ledger; style: Style; rendered: Rendered; seed: number } {
  const seed = 70_000 + i;
  const r = rng(seed);
  const kind = chance(r, 0.2) ? "card" : "bank";
  const ledger = makeLedger(r, kind, int(r, 12, 60), kind === "bank" && chance(r, 0.15));
  const style = randomStyle(r);
  return { ledger, style, rendered: render(ledger, style, rng(seed ^ 0x9e3779b9)), seed };
}

function score(format: Format) {
  let used = 0;
  let exact = 0;
  let proven = 0;
  const failures: string[] = [];
  for (let i = 0; i < COUNT; i++) {
    const c = build(i);
    if (format.skipSerialDates && c.style.date === "serial") continue;
    used++;
    let table: Table;
    try {
      const file = format.write(c.rendered.table as Table);
      table = isSpreadsheetFile(file) ? readXlsx(file).table : readCsv(file).table;
    } catch (err) {
      failures.push(`seed ${c.seed}: could not read the file: ${(err as Error).message.slice(0, 80)}`);
      continue;
    }
    const hint = c.ledger.kind === "card" && c.style.amount === "signed" ? { accountKind: "credit_card" } : {};
    const a = analyzeStatement(table, hint);
    const got = a.chronological;
    const want = c.ledger.rows;
    const same =
      got.length === want.length &&
      want.every((w, k) => {
        const g = got[k];
        return g && g.date === w.date && g.amountMinor === w.amount && g.description.replace(/\s+/g, " ") === w.desc;
      });
    if (same) exact++;
    else failures.push(`seed ${c.seed}: ${got.length} rows read of ${want.length} (${c.style.amount}/${c.style.date}/${c.style.header})`);
    if (a.reconciliation.status === "verified" && a.canCommit) proven++;
  }
  return { used, exact, proven, failures };
}

describe("parsing benchmark: real files in many formats, read back and scored against the ledger they came from", () => {
  const rows: string[] = [];
  for (const format of FORMATS) {
    it(`${format.name}`, () => {
      const s = score(format);
      rows.push(
        `| ${format.name} | ${s.used} | ${s.exact} (${((100 * s.exact) / s.used).toFixed(1)}%) | ${s.proven} (${((100 * s.proven) / s.used).toFixed(1)}%) |`,
      );
      if (process.env.BENCH_REPORT) console.log(`BENCH ${format.name}: ${s.exact}/${s.used} exact, ${s.proven}/${s.used} proven`, s.failures.slice(0, 5));
      // every row of every statement must come back exactly, in every format the readers claim to support
      expect(s.failures.slice(0, 5)).toEqual([]);
      expect(s.exact).toBe(s.used);
    });
  }
});
