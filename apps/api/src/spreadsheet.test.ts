import * as XLSX from "@e965/xlsx";
import { describe, expect, it } from "vitest";
import { isSpreadsheetFile, readXlsx } from "./spreadsheet.js";

describe("legacy spreadsheet reading", () => {
  it("reads a real BIFF .xls workbook without changing its cell values", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Date", "Description", "Amount"],
        ["2025-01-03", "UPI SHOP", -125.5],
      ]),
      "Statement",
    );
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xls" }) as Buffer;

    expect(buffer.subarray(0, 4)).toEqual(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));
    expect(isSpreadsheetFile(buffer)).toBe(true);
    expect(readXlsx(buffer)).toEqual({
      sheetNames: ["Statement"],
      table: [
        ["Date", "Description", "Amount"],
        ["2025-01-03", "UPI SHOP", -125.5],
      ],
    });
  });

  it("reads bank .xls files that are HTML tables rather than BIFF workbooks", () => {
    const buffer = Buffer.from(
      "<html><body><table><tr><th>Date</th><th>Amount</th></tr><tr><td>2025-01-01</td><td>25</td></tr></table></body></html>",
    );

    expect(isSpreadsheetFile(buffer)).toBe(true);
    expect(readXlsx(buffer).table).toEqual([
      ["Date", "Amount"],
      ["2025-01-01", 25],
    ]);
  });
});
