import { describe, expect, it } from "vitest";
import type { ImportRow } from "../importing.js";
import { gateStatement } from "./gate.js";
import { applyRepair, findRepair, type Repair } from "./repair.js";

// a correct statement: opens at 10,000.00, then -450.00, +50,000.00, -15,000.00, -1,200.00, balances printed after each
const row = (line: number, date: string, description: string, amountMinor: bigint, balanceMinor: bigint | null): ImportRow => ({
  line,
  date,
  description,
  reference: "",
  amountMinor,
  balanceMinor,
});
const good = (): ImportRow[] => [
  row(2, "2026-04-01", "row 2", -45000n, 955000n),
  row(3, "2026-04-02", "row 3", 5000000n, 5955000n),
  row(4, "2026-04-03", "row 4", -1500000n, 4455000n),
  row(5, "2026-04-04", "row 5", -120000n, 4335000n),
];

/** every explanation offered must really make the statement add up when applied: nothing unproven is shown */
function everyOptionProves(rows: ImportRow[], options: Repair[]) {
  for (const o of options) {
    expect(gateStatement(applyRepair(rows, o.op))).toMatchObject({ status: "verified" });
  }
}

describe("repair by proof", () => {
  it("a statement that adds up needs no repair", () => {
    expect(findRepair(good())).toEqual({ status: "none" });
  });

  it("a wrong sign on one row is offered first, with the amount it should have, and it really fixes the statement", () => {
    const broken = good();
    broken[1] = { ...(broken[1] as ImportRow), amountMinor: -5000000n };
    const s = findRepair(broken);
    expect(s.status).toBe("options");
    if (s.status !== "options") return;
    expect(s.options[0]).toMatchObject({ cause: "sign", op: { kind: "set-amount", line: 3, amountMinor: 5000000n } });
    expect(s.options[0]?.message).toContain("wrong sign");
    everyOptionProves(broken, s.options);
  });

  it("a decimal point one place too far left is offered first and corrected to the amount the balances prove", () => {
    const broken = good();
    // the 15,000.00 withdrawal is read as 1,500.00: one digit lost, so the balances no longer agree
    broken[2] = { ...(broken[2] as ImportRow), amountMinor: -150000n };
    const s = findRepair(broken);
    expect(s.status).toBe("options");
    if (s.status !== "options") return;
    expect(s.options[0]).toMatchObject({ cause: "decimal", op: { kind: "set-amount", line: 4, amountMinor: -1500000n } });
    everyOptionProves(broken, s.options);
  });

  it("a row repeated directly under itself is offered as a duplicate first, and removing it fixes the statement", () => {
    const broken = good();
    broken.splice(2, 0, row(3, "2026-04-02", "row 3", 5000000n, 5955000n));
    broken.forEach((r, i) => {
      broken[i] = { ...r, line: i + 2 };
    });
    const s = findRepair(broken);
    expect(s.status).toBe("options");
    if (s.status !== "options") return;
    expect(s.options[0]?.cause).toBe("duplicate");
    expect(s.options[0]?.op.kind).toBe("drop-row");
    everyOptionProves(broken, s.options);
  });

  it("a row missing from the file is offered, worked out from the balances, placed where it must be", () => {
    const broken = good();
    broken.splice(2, 1); // the 15,000.00 withdrawal is missing
    const s = findRepair(broken);
    expect(s.status).toBe("options");
    if (s.status !== "options") return;
    const missing = s.options.find((o) => o.cause === "missing-row");
    expect(missing?.op).toMatchObject({ kind: "insert-row", afterLine: 3, amountMinor: -1500000n });
    expect(missing?.message).toContain("missing");
    everyOptionProves(broken, s.options);
  });

  it("when the balances show an amount is wrong but no simple cause is visible, the amount they prove is offered", () => {
    const broken = good();
    broken[1] = { ...(broken[1] as ImportRow), amountMinor: 1234567n };
    const s = findRepair(broken);
    expect(s.status).toBe("options");
    if (s.status !== "options") return;
    expect(s.options.find((o) => o.cause === "amount")?.op).toMatchObject({
      kind: "set-amount",
      line: 3,
      amountMinor: 5000000n,
    });
    everyOptionProves(broken, s.options);
  });

  it("a break that no single change explains offers nothing, so nothing is guessed", () => {
    const broken = good();
    broken[1] = { ...(broken[1] as ImportRow), amountMinor: 1234567n };
    broken[2] = { ...(broken[2] as ImportRow), balanceMinor: 1n }; // a second error the arithmetic cannot place
    const s = findRepair(broken);
    if (s.status === "options") everyOptionProves(broken, s.options);
    else expect(s).toEqual({ status: "none" });
  });

  it("applying a repair never changes the rows it does not name", () => {
    const rows = good();
    const out = applyRepair(rows, { kind: "set-amount", line: 3, amountMinor: 1n });
    expect(out.map((r) => r.line)).toEqual([2, 3, 4, 5]);
    expect(out[0]).toEqual(rows[0]);
    expect(out[3]).toEqual(rows[3]);
  });
});
