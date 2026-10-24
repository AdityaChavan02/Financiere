import * as XLSX from "@e965/xlsx";
import { describe, expect, it } from "vitest";
import { readXlsx } from "./spreadsheet.js";

/** Synthetic workbook: a cover sheet first, as some banks export, then the statement (suspected defect I-004). */
const coverThenStatement = () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Account summary"],
      ["Customer", "Invented Person"],
      ["Opening balance", 10000],
    ]),
    "Summary",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
      ["01/04/2026", "UPI-ZOMATO", 450, "", 9550],
    ]),
    "Statement",
  );
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};

describe("a workbook whose first sheet is not the statement (I-004)", () => {
  it("reads the sheet that holds the transactions, and still reports every sheet name", () => {
    const { sheetNames, table } = readXlsx(coverThenStatement());
    expect(sheetNames).toEqual(["Summary", "Statement"]);
    expect(table.some((row) => row.includes("Narration"))).toBe(true);
  });

  it("falls back to the first sheet when no sheet has a statement header", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Notes"], ["nothing here"]]), "A");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Other"], ["nothing either"]]), "B");
    const { table } = readXlsx(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
    expect(table[0]?.[0]).toBe("Notes");
  });
});
