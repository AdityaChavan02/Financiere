import { describe, expect, it } from "vitest";
import type { ImportRow } from "../importing.js";
import { gateStatement } from "./gate.js";

// a statement starting at 10,000.00 with three rows: -450.00, +50,000.00, -15,000.00 (balances printed after each)
const row = (line: number, date: string, amountMinor: bigint, balanceMinor: bigint | null): ImportRow => ({
  line,
  date,
  description: `row ${line}`,
  reference: "",
  amountMinor,
  balanceMinor,
});
const clean = (): ImportRow[] => [
  row(2, "2026-04-01", -45000n, 955000n),
  row(3, "2026-04-02", 5000000n, 5955000n),
  row(4, "2026-04-03", -1500000n, 4455000n),
];

describe("gateStatement", () => {
  it("verifies a statement whose balances add up, and states its opening, closing and period", () => {
    const p = gateStatement(clean());
    expect(p).toEqual({
      status: "verified",
      checked: 2,
      openingMinor: 1000000n,
      closingMinor: 4455000n,
      periodFrom: "2026-04-01",
      periodTo: "2026-04-03",
    });
  });

  it("accepts the same statement listed newest first", () => {
    const newestFirst = [...clean()].reverse();
    expect(gateStatement(newestFirst)).toMatchObject({ status: "verified", openingMinor: 1000000n, closingMinor: 4455000n });
  });

  it("labels a statement with no balance column unverified, and never calls it broken", () => {
    const rows = clean().map((r) => ({ ...r, balanceMinor: null }));
    expect(gateStatement(rows)).toEqual({
      status: "unverified",
      reason: "no-balance-column",
      periodFrom: "2026-04-01",
      periodTo: "2026-04-03",
    });
  });

  it("labels a statement with only one printed balance unverified, because one balance proves nothing", () => {
    const rows = clean().map((r, i) => ({ ...r, balanceMinor: i === 0 ? r.balanceMinor : null }));
    expect(gateStatement(rows)).toMatchObject({ status: "unverified", reason: "too-few-balances" });
  });

  it("refuses a statement whose balance chain breaks, and names the line where it breaks", () => {
    const rows = clean();
    rows[1] = { ...rows[1]!, amountMinor: -5000000n }; // the deposit was read as a withdrawal
    const p = gateStatement(rows);
    expect(p).toMatchObject({ status: "broken", reason: "balance-chain", line: 3 });
    if (p.status === "broken") expect(p.message).toContain("line 3");
  });

  it("does not mistake a blank balance cell for a broken chain: the row still moves the money", () => {
    const rows = clean();
    rows[1] = { ...rows[1]!, balanceMinor: null };
    expect(gateStatement(rows)).toMatchObject({ status: "verified", closingMinor: 4455000n });
  });

  it("refuses a statement that states an opening balance its rows do not give", () => {
    const p = gateStatement(clean(), { openingMinor: 900000n }, "INR");
    expect(p).toMatchObject({ status: "broken", reason: "opening-mismatch" });
    if (p.status === "broken") expect(p.message).toContain("₹9,000.00");
  });

  it("refuses a statement that states a closing balance its last row does not give", () => {
    const p = gateStatement(clean(), { closingMinor: 4000000n });
    expect(p).toMatchObject({ status: "broken", reason: "closing-mismatch" });
  });

  it("accepts stated balances that agree with the rows", () => {
    expect(gateStatement(clean(), { openingMinor: 1000000n, closingMinor: 4455000n })).toMatchObject({
      status: "verified",
    });
  });
});
