/**
 * The statement reader on hand-made statements: layouts recognised by arithmetic, problems offered as choices,
 * and breaks located and explained. The generated, many-layout suite is importing.layouts.test.ts.
 */
import { describe, expect, it } from "vitest";
import { analyzeStatement, applyFixes, inferLayout, type Table } from "./index.js";

const banner: Table = [["XYZ BANK LTD"], ["Statement of account 01/04/2026 to 03/04/2026"], []];
const amounts = (t: Table, opts = {}) =>
  analyzeStatement(t, opts).chronological.map((r) => Number(r.amountMinor) / 100);

describe("separate withdrawal and deposit columns", () => {
  const hdfc: Table = [
    ...banner,
    ["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"],
    ["01/04/26", "UPI-ZOMATO-ORDER-1", "R1", "01/04/26", "450.00", "", "9,550.00"],
    ["02/04/26", "NEFT CR-ACME PAYROLL", "R2", "02/04/26", "", "50,000.00", "59,550.00"],
    ["03/04/26", "ATM WDL PUNE", "R3", "03/04/26", "15,000.00", "", "44,550.00"],
  ];

  it("reads the layout, verifies it, and works out the opening balance", () => {
    const a = analyzeStatement(hdfc);
    expect(a.layout?.mapping).toMatchObject({ date: 0, description: 1, debit: 4, credit: 5, balance: 6 });
    expect(amounts(hdfc)).toEqual([-450, 50000, -15000]);
    expect(a.reconciliation).toMatchObject({
      status: "verified",
      openingMinor: 1_000_000n,
      openingDate: "2026-03-31",
      closingMinor: 4_455_000n,
    });
    expect(a.canCommit).toBe(true);
  });

  it("does not need the header at all", () => {
    const noHeader = hdfc.slice(4);
    const a = analyzeStatement(noHeader);
    expect(a.layout?.headerRow).toBe(-1);
    expect(amounts(noHeader)).toEqual([-450, 50000, -15000]);
    expect(a.reconciliation.status).toBe("verified");
  });

  it("does not need English header words", () => {
    const hindi: Table = [
      ["तारीख", "विवरण", "निकासी", "जमा", "शेष"],
      ["01/04/2026", "UPI-ZOMATO", "450.00", "", "9,550.00"],
      ["02/04/2026", "SALARY", "", "50,000.00", "59,550.00"],
      ["03/04/2026", "ATM WDL", "15,000.00", "", "44,550.00"],
      ["04/04/2026", "BESCOM BILL", "1,200.00", "", "43,350.00"],
    ];
    const a = analyzeStatement(hindi);
    expect(a.layout?.mapping).toMatchObject({ date: 0, description: 1, debit: 2, credit: 3, balance: 4 });
    expect(amounts(hindi)).toEqual([-450, 50000, -15000, -1200]);
    expect(a.reconciliation.status).toBe("verified");
  });

  it("reads a statement listed newest first", () => {
    const newest: Table = [hdfc[3] as never, ...hdfc.slice(4).reverse()];
    const a = analyzeStatement(newest);
    expect(a.layout?.newestFirst).toBe(true);
    expect(amounts(newest)).toEqual([-450, 50000, -15000]);
    expect(a.reconciliation).toMatchObject({ status: "verified", openingMinor: 1_000_000n });
  });

  it("puts the credit column before the debit column when the headers say so", () => {
    const flipped = hdfc.map((r) => [r[0], r[1], r[2], r[3], r[5], r[4], r[6]]) as Table;
    expect(amounts(flipped)).toEqual([-450, 50000, -15000]);
  });
});

describe("one amount column with a debit/credit marker", () => {
  const marked = (flagHeader: string, dr: string, cr: string): Table => [
    ["Date", "Narration", "Amount", flagHeader, "Balance"],
    ["01/04/2026", "UPI-ZOMATO", "450.00", dr, "9,550.00"],
    ["02/04/2026", "SALARY", "50,000.00", cr, "59,550.00"],
    ["03/04/2026", "ATM WDL", "15,000.00", dr, "44,550.00"],
  ];

  it.each([
    ["Type", "DEBIT", "CREDIT"],
    ["Dr/Cr", "Dr", "Cr"],
    ["Txn type", "D", "C"],
    ["", "W", "D"],
  ])("a marker column headed %j (%s / %s)", (header, dr, cr) => {
    const t = marked(header, dr, cr);
    const a = analyzeStatement(t);
    expect(a.layout?.mapping.flag).toBe(3);
    expect(amounts(t)).toEqual(dr === "W" ? [-450, 50000, -15000] : [-450, 50000, -15000]);
    expect(a.reconciliation).toMatchObject({ status: "verified", openingMinor: 1_000_000n });
  });
});

describe("one signed amount column", () => {
  const signed: Table = [
    ["Date", "Description", "Amount", "Balance"],
    ["01/04/2026", "UPI-ZOMATO", "-450.00", "9,550.00"],
    ["02/04/2026", "SALARY", "50,000.00", "59,550.00"],
    ["03/04/2026", "ATM WDL", "-15,000.00", "44,550.00"],
  ];

  it("reads signs as printed, in brackets, with a trailing minus, and with Dr/Cr written after the number", () => {
    expect(amounts(signed)).toEqual([-450, 50000, -15000]);
    const brackets = signed.map((r, i) => (i === 1 ? [r[0], r[1], "(450.00)", r[3]] : r)) as Table;
    expect(amounts(brackets)[0]).toBe(-450);
    const trailing = signed.map((r, i) => (i === 1 ? [r[0], r[1], "450.00-", r[3]] : r)) as Table;
    expect(amounts(trailing)[0]).toBe(-450);
    const suffix: Table = [
      ["Date", "Description", "Amount", "Balance"],
      ["01/04/2026", "UPI-ZOMATO", "450.00 Dr", "9,550.00 Cr"],
      ["02/04/2026", "SALARY", "50,000.00 Cr", "59,550.00 Cr"],
      ["03/04/2026", "ATM WDL", "15,000.00Dr", "44,550.00 Cr"],
    ];
    expect(amounts(suffix)).toEqual([-450, 50000, -15000]);
    expect(analyzeStatement(suffix).reconciliation.status).toBe("verified");
  });

  it("reads an overdrawn account, where the balance goes negative", () => {
    const od: Table = [
      ["Date", "Description", "Amount", "Balance"],
      ["01/04/2026", "RENT", "-5,000.00", "-1,000.00"],
      ["02/04/2026", "SALARY", "3,000.00", "2,000.00"],
      ["03/04/2026", "EMI", "-3,500.00", "-1,500.00"],
    ];
    const a = analyzeStatement(od);
    expect(a.reconciliation).toMatchObject({ status: "verified", openingMinor: 400_000n });
  });
});

describe("a credit card statement", () => {
  const card: Table = [
    ["Date", "Transaction details", "Amount (Rs.)", "Outstanding"],
    ["01/04/2026", "SWIGGY ORDER", "1,000.00", "5,000.00"],
    ["05/04/2026", "PAYMENT RECEIVED THANK YOU", "2,500.00 Cr", "2,500.00"],
    ["07/04/2026", "AMAZON PAY", "700.00", "3,200.00"],
  ];

  it("purchases are money out and payments money in, and the opening is what was owed", () => {
    const a = analyzeStatement(card, { accountKind: "credit_card" });
    expect(amounts(card, { accountKind: "credit_card" })).toEqual([-1000, 2500, -700]);
    expect(a.layout?.semantics).toBe("card");
    expect(a.reconciliation).toMatchObject({ status: "verified", openingMinor: -400_000n });
  });

  it("is recognised as a card from the Cr tags alone, with no account kind", () => {
    expect(amounts(card)).toEqual([-1000, 2500, -700]);
  });
});

describe("noise banks add", () => {
  const rows: Table = [
    ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
    ["01/04/2026", "UPI-ZOMATO ORDER 12345 BANGALORE", "450.00", "", "9,550.00"],
    ["", "KARNATAKA IN", "", "", ""],
    ["02/04/2026", "SALARY", "", "50,000.00", "59,550.00"],
    ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
    ["Page 2 of 3"],
    ["03/04/2026", "ATM WDL", "15,000.00", "", "44,550.00"],
    ["", "Closing Balance", "", "", "44,550.00"],
    ["This is a computer generated statement"],
  ];

  it("joins a wrapped narration, skips repeated headers, page marks, totals and disclaimers", () => {
    const a = analyzeStatement(rows);
    expect(a.chronological.map((r) => r.description)).toEqual([
      "UPI-ZOMATO ORDER 12345 BANGALORE KARNATAKA IN",
      "SALARY",
      "ATM WDL",
    ]);
    expect(a.issues).toEqual([]);
    expect(a.reconciliation.status).toBe("verified");
  });

  it("an opening balance row at the top is not a transaction, and it is used to cross-check", () => {
    const withOpening: Table = [
      rows[0] as never,
      ["01/04/2026", "Opening Balance", "", "", "10,000.00"],
      ...rows.slice(1),
    ];
    const a = analyzeStatement(withOpening);
    expect(a.chronological).toHaveLength(3);
    expect(a.reconciliation.status).toBe("verified");
  });
});

describe("dates", () => {
  it("reads day-first by default and month-first only when the file proves it", () => {
    const dayFirst: Table = [
      ["Date", "Description", "Amount", "Balance"],
      ["03/04/2026", "A", "-100.00", "900.00"],
      ["04/04/2026", "B", "-100.00", "800.00"],
    ];
    expect(analyzeStatement(dayFirst).chronological[0]?.date).toBe("2026-04-03");
    const monthFirst: Table = [
      ["Date", "Description", "Amount", "Balance"],
      ["04/03/2026", "A", "-100.00", "900.00"],
      ["04/13/2026", "B", "-100.00", "800.00"],
    ];
    const a = analyzeStatement(monthFirst);
    expect(a.chronological.map((r) => r.date)).toEqual(["2026-04-03", "2026-04-13"]);
    expect(a.warnings.join(" ")).toMatch(/month first/);
  });

  it("reads Excel day numbers and text months", () => {
    const serial: Table = [
      ["Txn Date", "Description", "Debit", "Credit", "Balance"],
      [46113, "A", 450, "", 9550],
      [46114, "B", "", 50000, 59550],
    ];
    expect(analyzeStatement(serial).chronological.map((r) => r.date)).toEqual(["2026-04-01", "2026-04-02"]);
    const words: Table = [
      ["Date", "Description", "Debit", "Credit", "Balance"],
      ["1 Apr 2026", "A", "450.00", "", "9,550.00"],
      ["02-APR-26", "B", "", "50,000.00", "59,550.00"],
    ];
    expect(analyzeStatement(words).chronological.map((r) => r.date)).toEqual(["2026-04-01", "2026-04-02"]);
  });
});

describe("rows that cannot be read, offered as choices", () => {
  const base: Table = [
    ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
    ["01/04/2026", "UPI-ZOMATO", "450.00", "", "9,550.00"],
    ["", "UPI-CHAI POINT", "30.00", "", "9,520.00"],
    ["02/04/2026", "SALARY", "", "50,000.00", "59,520.00"],
  ];

  it("a row with an amount but no date blocks the import and offers a way out", () => {
    const a = analyzeStatement(base);
    expect(a.canCommit).toBe(false);
    expect(a.issues).toHaveLength(1);
    const issue = a.issues[0];
    expect(issue).toMatchObject({ line: 3, kind: "missing-date", blocking: true });
    expect(issue?.options.map((o) => o.action)).toEqual([
      "enter-value",
      "use-previous-date",
      "use-next-date",
      "skip-row",
    ]);
  });

  it("using the date above makes the statement add up", () => {
    const a = applyFixes(base, analyzeStatement(base), [{ line: 3, action: "use-previous-date" }]);
    expect(a.issues).toEqual([]);
    expect(a.chronological.map((r) => r.description)).toEqual(["UPI-ZOMATO", "UPI-CHAI POINT", "SALARY"]);
    expect(a.chronological[1]?.date).toBe("2026-04-01");
    expect(a.reconciliation.status).toBe("verified");
    expect(a.canCommit).toBe(true);
  });

  it("typing the date, or taking the next row's date, also works", () => {
    const typed = applyFixes(base, analyzeStatement(base), [
      { line: 3, action: "enter-value", field: "date", value: "01/04/2026" },
    ]);
    expect(typed.canCommit).toBe(true);
    const next = applyFixes(base, analyzeStatement(base), [{ line: 3, action: "use-next-date" }]);
    expect(next.chronological[1]?.date).toBe("2026-04-02");
  });

  it("skipping the row leaves a statement that no longer adds up, and says so instead of importing it", () => {
    const a = applyFixes(base, analyzeStatement(base), [{ line: 3, action: "skip-row" }]);
    expect(a.issues).toEqual([]);
    expect(a.reconciliation.status).toBe("broken");
    expect(a.canCommit).toBe(false);
    expect(a.reconciliation.status === "broken" && a.reconciliation.diagnoses[0]?.kind).toBe("missing-row");
  });

  it("a missing amount is offered the same way", () => {
    const t: Table = [
      ["Date", "Description", "Amount", "Balance"],
      ["01/04/2026", "A", "-100.00", "900.00"],
      ["02/04/2026", "B", "", "800.00"],
      ["03/04/2026", "C", "-50.00", "750.00"],
    ];
    const a = analyzeStatement(t);
    expect(a.issues[0]).toMatchObject({ line: 3, kind: "missing-amount", blocking: true });
    const fixed = applyFixes(t, a, [{ line: 3, action: "enter-value", field: "amount", value: "-100.00" }]);
    expect(fixed.canCommit).toBe(true);
    expect(fixed.reconciliation.status).toBe("verified");
  });

  it("a line holding only a date is the bank's own \"as on\" line, not a payment with its amount missing", () => {
    const t: Table = [
      ["Date", "Description", "Amount", "Balance"],
      ["01/04/2026", "A", "-100.00", "900.00"],
      ["10/10/2026", "10/10/2026", "", ""],
      ["03/04/2026", "C", "-50.00", "850.00"],
    ];
    const a = analyzeStatement(t);
    expect(a.issues).toEqual([]);
    // a payment that has a description and no amount is still reported
    const real: Table = [t[0] as Table[number], t[1] as Table[number], ["10/10/2026", "Rent", "", ""], t[3] as Table[number]];
    expect(analyzeStatement(real).issues[0]).toMatchObject({ kind: "missing-amount", blocking: true });
  });

  it("an unreadable date or amount is a blocking issue with choices, not a silent drop", () => {
    const t: Table = [
      ["Date", "Description", "Amount", "Balance"],
      ["01/04/2026", "A", "-100.00", "900.00"],
      ["2nd of April", "B", "-100.00", "800.00"],
      ["03/04/2026", "C", "ten rupees", "700.00"],
    ];
    const kinds = analyzeStatement(t).issues.map((i) => i.kind);
    expect(kinds).toEqual(["unreadable-date", "unreadable-amount"]);
  });
});

describe("a statement that does not add up is never imported, and the cause is named", () => {
  const good: Table = [
    ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
    ["01/04/2026", "UPI-ZOMATO", "450.00", "", "9,550.00"],
    ["02/04/2026", "SALARY", "", "50,000.00", "59,550.00"],
    ["03/04/2026", "ATM WDL", "15,000.00", "", "44,550.00"],
    ["04/04/2026", "BESCOM BILL", "1,200.00", "", "43,350.00"],
    ["05/04/2026", "RENT", "20,000.00", "", "23,350.00"],
    ["06/04/2026", "UPI-CHAI", "30.00", "", "23,320.00"],
  ];
  const kindOf = (t: Table) => {
    const r = analyzeStatement(t).reconciliation;
    return r.status === "broken" ? r.diagnoses[0] : null;
  };

  it("a dropped row: the missing amount and where", () => {
    const dropped = good.filter((_, i) => i !== 4);
    const d = kindOf(dropped);
    expect(d).toMatchObject({ kind: "missing-row" });
    expect(d?.suggestion).toMatchObject({ action: "insert-row", amountMinor: -120000n });
  });

  it("a flipped sign: which row", () => {
    const flipped = good.map((r, i) => (i === 4 ? [r[0], r[1], "", "1,200.00", r[4]] : r)) as Table;
    expect(kindOf(flipped)).toMatchObject({
      kind: "sign-flipped",
      line: 5,
      suggestion: { action: "flip-sign", line: 5 },
    });
  });

  it("a duplicated row: which row", () => {
    const dup: Table = [...good.slice(0, 4), good[3] as never, ...good.slice(4)];
    expect(kindOf(dup)).toMatchObject({ kind: "extra-row", suggestion: { action: "skip-row" } });
  });

  it("an amount typed wrong", () => {
    const wrong = good.map((r, i) => (i === 3 ? [r[0], r[1], "15,500.00", "", r[4]] : r)) as Table;
    const r = analyzeStatement(wrong);
    expect(r.canCommit).toBe(false);
    expect(r.reconciliation.status).toBe("broken");
  });

  it("two rows whose balances are in the other order on one day are put right", () => {
    const sameDay: Table = [
      ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Balance"],
      ["01/04/2026", "OPENING SALARY", "", "10,000.00", "10,000.00"],
      ["02/04/2026", "RENT", "4,000.00", "", "7,000.00"],
      ["02/04/2026", "SALARY", "", "1,000.00", "11,000.00"],
      ["03/04/2026", "EMI", "500.00", "", "6,500.00"],
    ];
    const a = analyzeStatement(sameDay);
    expect(a.reconciliation.status).toBe("verified");
    expect(a.chronological.map((r) => r.description)).toEqual(["OPENING SALARY", "SALARY", "RENT", "EMI"]);
  });

  it("the statement's own stated opening balance catches a wrong first row, which balances alone cannot", () => {
    const withStated: Table = [
      ["Opening Balance: 10,000.00"],
      ...good.map((r, i) => (i === 1 ? [r[0], r[1], "", "450.00", r[4]] : r)),
    ] as Table;
    const r = analyzeStatement(withStated).reconciliation;
    expect(r.status === "broken" && r.diagnoses.some((d) => d.kind === "sign-flipped" && d.line === 3)).toBe(
      true,
    );
  });

  it("without a balance column it says the import cannot be proven", () => {
    const t: Table = [
      ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt."],
      ["01/04/2026", "UPI-ZOMATO", "450.00", ""],
      ["02/04/2026", "SALARY", "", "50,000.00"],
    ];
    const a = analyzeStatement(t);
    expect(a.reconciliation).toMatchObject({ status: "unverified", reason: "no-balance-column" });
    expect(a.warnings.join(" ")).toMatch(/cannot be proven/);
    expect(a.canCommit).toBe(true);
  });
});

describe("inferLayout on its own", () => {
  it("gives nothing for a file with no dates", () => {
    expect(
      inferLayout([
        ["a", "b"],
        ["c", "d"],
      ]),
    ).toBeNull();
  });
});
