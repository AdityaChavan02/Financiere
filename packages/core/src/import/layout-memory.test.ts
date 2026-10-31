import { describe, expect, it } from "vitest";
import type { ColumnMapping, Table } from "../importing.js";
import { chooseMapping, layoutSignature } from "./layout-memory.js";

const header = ["Txn Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"];
// opens at 10,000.00: -450.00, +50,000.00, -15,000.00
const table: Table = [
  header,
  ["01/04/2026", "TEA", "450.00", "", "9550.00"],
  ["02/04/2026", "SALARY", "", "50000.00", "59550.00"],
  ["03/04/2026", "RENT", "15000.00", "", "44550.00"],
];
const right: Partial<ColumnMapping> = { date: 0, description: 1, debit: 2, credit: 3, balance: 4 };
const swapped: Partial<ColumnMapping> = { date: 0, description: 1, debit: 3, credit: 2, balance: 4 };

describe("layoutSignature", () => {
  it("is the same for the same headings however they are cased or spaced, and ignores trailing blanks", () => {
    expect(layoutSignature(header)).toBe(
      layoutSignature(header.map((h) => `  ${h.toUpperCase()} `).concat("", "")),
    );
  });
  it("differs when the columns differ", () => {
    expect(layoutSignature(header)).not.toBe(layoutSignature(["Date", "Details", "Amount", "Balance"]));
  });
});

describe("chooseMapping", () => {
  it("starts from the remembered match when its rows still add up", () => {
    const c = chooseMapping(table, 0, swapped, right, "INR");
    expect(c.source).toBe("remembered");
    expect(c.mapping).toBe(right);
    expect(c.rows).toHaveLength(3);
  });
  it("drops a remembered match whose rows contradict their own balances, and says so", () => {
    const c = chooseMapping(table, 0, right, swapped, "INR");
    expect(c.source).toBe("fresh");
    expect(c.mapping).toBe(right);
    expect(c.note).toMatch(/no longer fits/);
  });
  it("drops a remembered match that reads no rows", () => {
    const c = chooseMapping([header], 0, right, right, "INR");
    expect(c.source).toBe("fresh");
  });
  it("uses the fresh guess without a note when nothing is remembered", () => {
    const c = chooseMapping(table, 0, right, null, "INR");
    expect(c).toMatchObject({ source: "fresh", note: null });
  });
});
