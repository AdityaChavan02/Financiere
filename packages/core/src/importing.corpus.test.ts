/**
 * Synthetic statements in layouts common to Indian banks, used to prove or dismiss suspected import defects.
 * They are made up (invented narrations, invented balances) from public knowledge of the layouts; they show the code
 * handles THESE layouts, not that every real statement parses. Real, anonymised statements still have to confirm.
 *
 * `it.fails` marks a defect that is confirmed and not fixed yet: the test states the correct behaviour, it passes
 * while the defect exists, and turns red the day the defect is fixed, which is the cue to change it to `it`.
 * (None are open now: the flag-column defects below were fixed by reading the layout from the data, not the heading.)
 */
import { describe, expect, it } from "vitest";
import { analyzeStatement } from "./import/analyze.js";
import {
  dateOrderWarning,
  deriveOpening,
  detectDateOrder,
  detectHeaderRow,
  findStatementSummary,
  normalizeRows,
  openingMismatch,
  suggestMapping,
  type Table,
} from "./importing.js";

const run = (table: Table, tweak: Record<string, unknown> = {}) => {
  const header = detectHeaderRow(table);
  const mapping = { ...suggestMapping(table[header] ?? [], table), ...tweak } as Parameters<
    typeof normalizeRows
  >[2];
  return { mapping, ...normalizeRows(table, header, mapping, "INR") };
};

// bank banner rows above the header, as banks put them
const banner: Table = [
  ["XYZ BANK LTD"],
  ["Statement of account for the period 01/04/2026 to 03/04/2026"],
  [],
];

const hdfcStyle: Table = [
  ...banner,
  ["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"],
  ["01/04/26", "UPI-ZOMATO-ORDER-1", "R1", "01/04/26", "450.00", "", "9,550.00"],
  ["02/04/26", "NEFT CR-ACME PAYROLL", "R2", "02/04/26", "", "50,000.00", "59,550.00"],
  ["03/04/26", "ATM WDL PUNE", "R3", "03/04/26", "15,000.00", "", "44,550.00"],
];

const iciciStyle: Table = [
  ...banner,
  [
    "S No.",
    "Value Date",
    "Transaction Date",
    "Cheque Number",
    "Transaction Remarks",
    "Withdrawal Amount (INR )",
    "Deposit Amount (INR )",
    "Balance (INR )",
  ],
  [1, "01/04/2026", "01/04/2026", "", "UPI/SWIGGY/8822", "450.00", "0.00", "9,550.00"],
  [2, "02/04/2026", "02/04/2026", "", "BIL/BPAY/BESCOM", "1,200.00", "0.00", "8,350.00"],
];

const sbiStyle: Table = [
  ["Txn Date", "Value Date", "Description", "Ref No./Cheque No.", "Debit", "Credit", "Balance"],
  ["1 Apr 2026", "1 Apr 2026", "TO TRANSFER-UPI/DR/123", "", "450.00", "", "9,550.00"],
  ["2 Apr 2026", "2 Apr 2026", "BY TRANSFER-SALARY", "", "", "50,000.00", "59,550.00"],
];

describe("separate money-out and money-in columns (HDFC, ICICI, SBI style)", () => {
  for (const [name, table] of [
    ["HDFC", hdfcStyle],
    ["ICICI", iciciStyle],
    ["SBI", sbiStyle],
  ] as const) {
    it(`${name}: every row is read with the right sign and the opening balance works out`, () => {
      const r = run(table);
      expect(r.errors).toEqual([]);
      expect(r.rows.length).toBeGreaterThan(1);
      expect(r.rows[0]?.amountMinor).toBe(-45000n);
      const opening = deriveOpening(r.rows);
      expect(opening).toMatchObject({ ok: true, openingMinor: 1_000_000n });
    });
  }
});

describe("a single amount column with a separate Dr/Cr flag column (I-008)", () => {
  const withFlag = (flagHeader: string, dr: string, cr: string): Table => [
    ...banner,
    ["Date", "Narration", "Amount", flagHeader, "Balance"],
    ["01/04/2026", "UPI-ZOMATO", "450.00", dr, "9,550.00"],
    ["02/04/2026", "SALARY", "50,000.00", cr, "59,550.00"],
    ["03/04/2026", "ATM WDL", "15,000.00", dr, "44,550.00"],
  ];
  const expected = [-45000n, 5_000_000n, -1_500_000n];

  it("a column headed 'Type' holding DEBIT/CREDIT: debits are money out without the person flipping anything", () => {
    expect(run(withFlag("Type", "DEBIT", "CREDIT")).rows.map((x) => x.amountMinor)).toEqual(expected);
  });
  it("a column headed 'Dr/Cr' holding Dr/Cr: the same", () => {
    expect(run(withFlag("Dr/Cr", "Dr", "Cr")).rows.map((x) => x.amountMinor)).toEqual(expected);
  });

  it("the opening balance of a flagged statement works out, and the flag column is not mistaken for an amount", () => {
    const r = run(withFlag("Type", "DEBIT", "CREDIT"));
    expect(r.errors).toEqual([]);
    expect(deriveOpening(r.rows)).toMatchObject({ ok: true, openingMinor: 1_000_000n });
  });

  it("even a column with no heading at all is found from its Dr/Cr words, and the statement is proved to add up", () => {
    const table = withFlag("", "Dr", "Cr");
    const a = analyzeStatement(table);
    expect(a.chronological.map((x) => x.amountMinor)).toEqual(expected);
    expect(a.reconciliation.status).toBe("verified");
  });

  it("a wrong sign on only the FIRST row cannot be seen from the balances: the opening balance comes out wrong and nothing flags it", () => {
    const rows = [
      {
        line: 1,
        date: "2026-04-01",
        description: "x",
        reference: "",
        amountMinor: 45000n,
        balanceMinor: 955000n,
      },
      {
        line: 2,
        date: "2026-04-02",
        description: "y",
        reference: "",
        amountMinor: 5000000n,
        balanceMinor: 5955000n,
      },
    ] as Parameters<typeof deriveOpening>[0];
    expect(deriveOpening(rows)).toMatchObject({ ok: true, openingMinor: 910000n }); // true opening was 1,000,000
  });

  it("a flag column with the wrong word on one row is not read as a signed column: the statement is refused", () => {
    const table = withFlag("Dr/Cr", "Dr", "Cr");
    (table[6] as string[])[3] = "Cr"; // the last debit is marked as a credit
    const a = analyzeStatement(table);
    expect(a.canCommit).toBe(false);
    expect(a.reconciliation.status).toBe("broken");
  });
});

describe("rows with no date (I-013)", () => {
  const blankDate: Table = [
    ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
    ["01/04/2026", "UPI-ZOMATO", "450.00", "", "9,550.00"],
    ["", "UPI-CHAI POINT", "30.00", "", "9,520.00"],
    ["02/04/2026", "SALARY", "", "50,000.00", "59,520.00"],
  ];

  it("a row with an amount but no date is reported, never silently dropped", () => {
    const r = run(blankDate);
    const kept = r.rows.some((x) => x.description.includes("CHAI"));
    expect(kept || r.errors.length > 0).toBe(true);
  });

  it("the error names the line, and the row is not imported", () => {
    const r = run(blankDate);
    expect(r.rows).toHaveLength(2);
    expect(r.errors).toEqual([{ line: 3, reason: 'Has an amount but no date ("UPI-CHAI POINT")' }]);
  });

  it("footers, totals and wrapped narrations (no amount, or a labelled total) are still skipped quietly", () => {
    const r = run([
      ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
      ["01/04/2026", "UPI-ZOMATO", "450.00", "", "9,550.00"],
      ["", "ORDER 8822 ON 31 MAR", "", "", ""],
      ["", "Total", "450.00", "0.00", ""],
      ["", "Closing Balance", "", "", "9,550.00"],
    ]);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(1);
  });
});

describe("numeric dates with no day above 12 (suspected: I-010)", () => {
  it("are read day-first with no warning, so a month-first file swaps day and month silently", () => {
    const monthFirst: Table = [
      ["Date", "Narration", "Amount"],
      ["03/04/2026", "RENT", "-15000.00"],
      ["05/06/2026", "FOOD", "-450.00"],
    ];
    const r = run(monthFirst);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]?.date).toBe("2026-04-03");
  });
});

describe("date order (I-010)", () => {
  const rows = (...dates: string[]): Table => dates.map((d) => [d, "x", "1.00"]);

  it("a day above 12 in the first place means day first, in the second place month first", () => {
    expect(detectDateOrder(rows("13/04/2026", "02/05/2026"), 0)).toBe("dmy");
    expect(detectDateOrder(rows("04/13/2026", "05/02/2026"), 0)).toBe("mdy");
  });

  it("all-small numbers cannot be told apart, conflicting evidence is ambiguous too, and words or ISO dates do not count", () => {
    expect(detectDateOrder(rows("03/04/2026", "05/06/2026"), 0)).toBe("ambiguous");
    expect(detectDateOrder(rows("13/04/2026", "04/13/2026"), 0)).toBe("ambiguous");
    expect(detectDateOrder(rows("1 Apr 2026", "2026-04-02"), 0)).toBe("none");
  });

  const header = ["Date", "Narration", "Amount"];
  it("warns when the file is ambiguous or contradicts the chosen order, and stays quiet otherwise", () => {
    const table = (...d: string[]): Table => [header, ...rows(...d)];
    expect(dateOrderWarning(table("03/04/2026"), 0, { date: 0 })).toMatch(/either way round/);
    expect(dateOrderWarning(table("04/13/2026"), 0, { date: 0 })).toMatch(/month first.*set to day first/);
    expect(dateOrderWarning(table("13/04/2026"), 0, { date: 0 })).toBeNull();
    expect(dateOrderWarning(table("04/13/2026"), 0, { date: 0, dateOrder: "mdy" })).toBeNull();
    expect(dateOrderWarning(table("1 Apr 2026"), 0, { date: 0, dateOrder: "mdy" })).toBeNull();
  });
});

describe("balances a statement states in words (I-014)", () => {
  it("finds opening and closing balances in label-and-value cells, in one cell, and in a transaction row", () => {
    expect(
      findStatementSummary(
        [
          ["Opening balance", 10000],
          ["Closing Balance", "9,550.00"],
        ],
        "INR",
      ),
    ).toEqual({
      opening: 1_000_000n,
      closing: 955_000n,
    });
    expect(findStatementSummary([["Opening Balance: 10,000.00"]], "INR")).toEqual({ opening: 1_000_000n });
    expect(findStatementSummary([["01/04/2026", "Opening Balance", "", "", "10,000.00"]], "INR")).toEqual({
      opening: 1_000_000n,
    });
    expect(findStatementSummary([["Date", "Narration", "Amount"]], "INR")).toEqual({});
  });

  it("flags a stated opening balance the balance column does not agree with, but not one that matches or is shown as owed", () => {
    expect(openingMismatch(1_000_000n, 910_000n, "INR")).toMatch(
      /opening balance is .*10,000.*works out to .*9,100/,
    );
    expect(openingMismatch(1_000_000n, 1_000_000n, "INR")).toBeNull();
    expect(openingMismatch(400_000n, -400_000n, "INR")).toBeNull();
    expect(openingMismatch(undefined, 1n, "INR")).toBeNull();
  });
});
