/**
 * Layout memory: a bank prints the same column headings every month, so once a person has matched the columns of one
 * statement and it added up, the next statement with the same headings starts from that match. The memory only ever
 * holds a layout that proved itself (the server stores it from a verified commit), and it is proved again every time:
 * a remembered match whose rows no longer add up is dropped for the fresh guess, and the person is told which was used.
 */
import { type Cell, type ColumnMapping, type ImportRow, type Table, normalizeRows } from "../importing.js";
import { normalizeText } from "../rules.js";
import { cellText } from "./cells.js";
import { gateStatement } from "./gate.js";

/** The headings of a statement, lower-cased and joined: the same bank layout gives the same text. Headings are not personal data. */
export function layoutSignature(headerCells: readonly Cell[]): string {
  const cells = headerCells.map((c) => normalizeText(cellText(c)));
  while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
  return cells.join("|").slice(0, 600);
}

export interface MemoryChoice {
  mapping: Partial<ColumnMapping>;
  /** "remembered": the stored match still adds up. "fresh": nothing stored, or the stored match no longer fits. */
  source: "remembered" | "fresh";
  rows: ImportRow[];
  note: string | null;
}

/**
 * Picks the column match to start from. `remembered` wins only when it reads at least one row and the rows it gives are not
 * contradicted by their own balances; otherwise `fresh` (the header-word guess) is used.
 */
export function chooseMapping(
  table: Table,
  headerRow: number,
  fresh: Partial<ColumnMapping>,
  remembered: Partial<ColumnMapping> | null,
  currency: string,
): MemoryChoice {
  const read = (m: Partial<ColumnMapping>): ImportRow[] | null => {
    if (m.date === undefined || m.description === undefined) return null;
    if (m.amount === undefined && m.debit === undefined && m.credit === undefined) return null;
    try {
      return normalizeRows(table, headerRow, m as ColumnMapping, currency).rows;
    } catch {
      return null;
    }
  };
  const freshRows = read(fresh) ?? [];
  if (!remembered) return { mapping: fresh, source: "fresh", rows: freshRows, note: null };
  const rows = read(remembered);
  if (rows && rows.length > 0 && gateStatement(rows, {}, currency).status !== "broken")
    return {
      mapping: remembered,
      source: "remembered",
      rows,
      note: "The columns were matched the way they were the last time this layout was imported and checked.",
    };
  return {
    mapping: fresh,
    source: "fresh",
    rows: freshRows,
    note: "A layout remembered from an earlier import no longer fits this file, so the columns were matched afresh.",
  };
}
