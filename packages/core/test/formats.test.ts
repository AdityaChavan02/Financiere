import { describe, expect, it } from "vitest";
import {
  detectTableFormat,
  leniantMinor,
  parseAccountsTable,
  parseActualTable,
  parseCategoriesTable,
  parseMerchantsTable,
  parseMintTable,
  parseOfx,
  parsePdfStatementText,
  parseQif,
  parseRulesTable,
  parseTradesTable,
  parseYnabTable,
} from "../src/index.js";

describe("lenient amounts", () => {
  it("reads the number shapes statements and exports use", () => {
    expect(leniantMinor("1,234.50", "INR")).toBe(123_450n);
    expect(leniantMinor("(45.00)", "INR")).toBe(-4_500n);
    expect(leniantMinor("-45", "INR")).toBe(-4_500n);
    expect(leniantMinor("45.00 Dr", "INR")).toBe(-4_500n);
    expect(leniantMinor("45.00 CR", "INR")).toBe(4_500n);
    expect(leniantMinor("1.234,56", "EUR")).toBe(123_456n);
    expect(leniantMinor("1,234", "INR")).toBe(123_400n);
    expect(leniantMinor("₹ 2,50,000.00", "INR")).toBe(25_000_000n);
    expect(leniantMinor("1000", "JPY")).toBe(1_000n);
    expect(leniantMinor("abc", "INR")).toBeNull();
    expect(leniantMinor("45.005", "INR")).toBeNull(); // would silently lose a paisa
  });
});

describe("QIF", () => {
  const bank = [
    "!Type:Bank",
    "D12/31/2025",
    "T-450.00",
    "PSwiggy",
    "MOrder 1",
    "LFood:Dining",
    "^",
    "D1/5'26",
    "T50,000.00",
    "PSalary",
    "LIncome",
    "^",
    "D01/06/2026",
    "T-1,000.00",
    "PTo savings",
    "L[Savings]",
    "^",
  ].join("\n");

  it("reads transactions, the Quicken apostrophe year, thousands, and transfers", () => {
    const s = parseQif(bank, { currency: "INR" });
    expect(s.transactions).toHaveLength(3);
    expect(s.transactions[0]).toMatchObject({
      date: "2025-12-31",
      amountMinor: -45_000n,
      payee: "Swiggy",
      category: "Food:Dining",
    });
    expect(s.transactions[1]).toMatchObject({ date: "2026-01-05", amountMinor: 5_000_000n });
    expect(s.transactions[2]).toMatchObject({ transferTo: "Savings", category: "" });
  });

  it("works out day-first from the data and warns when it cannot know", () => {
    const dmy = parseQif(
      ["!Type:Bank", "D25/12/2025", "T-1", "PX", "^", "D01/02/2026", "T-2", "PY", "^"].join("\n"),
      { currency: "INR" },
    );
    expect(dmy.transactions.map((t) => t.date)).toEqual(["2025-12-25", "2026-02-01"]);
    const vague = parseQif(["!Type:Bank", "D01/02/2026", "T-2", "PY", "^"].join("\n"), { currency: "INR" });
    expect(vague.warnings.join(" ")).toMatch(/month first/);
  });

  it("splits, an opening balance, and several accounts in one file", () => {
    const text = [
      "!Account",
      "NChecking",
      "TBank",
      "^",
      "!Type:Bank",
      "D1/1/2026",
      "T1000.00",
      "POpening Balance",
      "L[Checking]",
      "^",
      "D1/10/2026",
      "T-100.00",
      "PStore",
      "SGroceries",
      "$-60.00",
      "SHousehold",
      "$-40.00",
      "^",
      "!Account",
      "NCard",
      "TCCard",
      "^",
      "!Type:CCard",
      "D1/11/2026",
      "T-20.00",
      "PCafe",
      "^",
    ].join("\n");
    const s = parseQif(text, { currency: "INR" });
    expect(s.openingBalances).toEqual([{ account: "Checking", date: "2026-01-01", amountMinor: 100_000n }]);
    expect(s.accounts.map((a) => `${a.name}:${a.kind}`)).toEqual(["Checking:bank", "Card:credit_card"]);
    const store = s.transactions.find((t) => t.payee === "Store");
    expect(store?.account).toBe("Checking");
    expect(store?.splits.map((p) => p.amountMinor)).toEqual([-6_000n, -4_000n]);
    expect(s.transactions.find((t) => t.payee === "Cafe")?.account).toBe("Card");
  });

  it("drops a split that does not add up, with a warning, and skips unreadable dates", () => {
    const s = parseQif(
      [
        "!Type:Bank",
        "D1/10/2026",
        "T-100.00",
        "PStore",
        "SA",
        "$-60.00",
        "SB",
        "$-30.00",
        "^",
        "Dnot a date",
        "T-1",
        "PZ",
        "^",
      ].join("\n"),
      { currency: "INR" },
    );
    expect(s.transactions[0]?.splits).toHaveLength(0);
    expect(s.warnings.join(" ")).toMatch(/do not add up/);
    expect(s.warnings.join(" ")).toMatch(/not understood/);
  });

  it("reads investment actions into trades and income", () => {
    const text = [
      "!Type:Invst",
      "D2/3/2026",
      "NBuy",
      "YINFY",
      "I1,500.00",
      "Q10",
      "T15,000.00",
      "O20.00",
      "^",
      "D2/20/2026",
      "NSell",
      "YINFY",
      "I1,600.00",
      "Q4",
      "T6,400.00",
      "^",
      "D3/1/2026",
      "NDiv",
      "YINFY",
      "T120.00",
      "^",
    ].join("\n");
    const s = parseQif(text, { currency: "INR" });
    expect(s.trades.map((t) => `${t.ticker}:${t.qty}@${t.price}`)).toEqual([
      "INFY:10@1500.00",
      "INFY:-4@1600.00",
    ]);
    expect(s.trades[0]?.feeMinor).toBe(2_000n);
    expect(s.transactions[0]).toMatchObject({ amountMinor: 12_000n, date: "2026-03-01" });
  });
});

describe("OFX", () => {
  const ofx = `OFXHEADER:100
DATA:OFXSGML

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>INR
<BANKACCTFROM><BANKID>HDFC<ACCTID>501001234567<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105120000<TRNAMT>-450.00<FITID>20260105-1<NAME>UPI-SWIGGY &amp; CO<MEMO>order 1</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260106<TRNAMT>50000.00<FITID>20260106-1<NAME>SALARY</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>99550.00<DTASOF>20260106</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

  it("reads SGML OFX with FITIDs, currency, account and balance", () => {
    const s = parseOfx(ofx, "USD");
    expect(s.fileCurrency).toBe("INR");
    expect(s.transactions).toHaveLength(2);
    expect(s.transactions[0]).toMatchObject({
      date: "2026-01-05",
      amountMinor: -45_000n,
      payee: "UPI-SWIGGY & CO",
      externalId: "20260105-1",
    });
    expect(s.accounts[0]).toMatchObject({
      currency: "INR",
      balanceMinor: 9_955_000n,
      balanceDate: "2026-01-06",
    });
  });

  it("says so when there is nothing to import", () => {
    expect(parseOfx("<OFX></OFX>", "INR").warnings.join(" ")).toMatch(/No transactions/);
  });
});

describe("tables from other tools", () => {
  it("recognises each layout from its header", () => {
    expect(
      detectTableFormat(["Account", "Date", "Payee", "Category Group/Category", "Memo", "Outflow", "Inflow"]),
    ).toBe("ynab");
    expect(
      detectTableFormat([
        "Date",
        "Description",
        "Original Description",
        "Amount",
        "Transaction Type",
        "Category",
        "Account Name",
        "Labels",
        "Notes",
      ]),
    ).toBe("mint");
    expect(detectTableFormat(["Account", "Date", "Payee", "Notes", "Category", "Amount"])).toBe("actual");
    expect(detectTableFormat(["Date", "Ticker", "Qty", "Price"])).toBe("trades");
    expect(detectTableFormat(["name", "conditions", "actions"])).toBe("rules");
    expect(detectTableFormat(["Date", "Narration", "Withdrawal", "Deposit"])).toBeNull();
  });

  it("Mint: debit and credit words decide the sign, labels become tags", () => {
    const s = parseMintTable(
      [
        [
          "Date",
          "Description",
          "Original Description",
          "Amount",
          "Transaction Type",
          "Category",
          "Account Name",
          "Labels",
          "Notes",
        ],
        ["1/15/2026", "Swiggy", "SWIGGY BLR", "450.00", "debit", "Food", "HDFC", "trip, work", ""],
        ["1/16/2026", "Salary", "ACME", "50000", "credit", "Income", "HDFC", "", "jan"],
      ],
      { currency: "INR" },
    );
    expect(s.transactions[0]).toMatchObject({
      amountMinor: -45_000n,
      tags: ["trip", "work"],
      account: "HDFC",
      memo: "SWIGGY BLR",
    });
    expect(s.transactions[1]?.amountMinor).toBe(5_000_000n);
  });

  it("YNAB: outflow and inflow columns, group and category", () => {
    const s = parseYnabTable(
      [
        ["Account", "Flag", "Date", "Payee", "Category Group/Category", "Memo", "Outflow", "Inflow"],
        ["Bank", "", "01/15/2026", "Shop", "Everyday: Groceries", "weekly", "₹1,200.00", "₹0.00"],
        ["Bank", "", "01/16/2026", "Employer", "Inflow: Ready to Assign", "", "₹0.00", "₹50,000.00"],
      ],
      { currency: "INR" },
    );
    expect(s.transactions[0]).toMatchObject({
      amountMinor: -120_000n,
      category: "Groceries",
      memo: "weekly",
    });
    expect(s.transactions[1]?.amountMinor).toBe(5_000_000n);
  });

  it("Actual: ISO dates and a signed amount", () => {
    const s = parseActualTable(
      [
        ["Account", "Date", "Payee", "Notes", "Category", "Amount"],
        ["Bank", "2026-01-15", "Shop", "n", "Food", "-12.50"],
      ],
      { currency: "INR" },
    );
    expect(s.transactions[0]).toMatchObject({ date: "2026-01-15", amountMinor: -1_250n, category: "Food" });
  });

  it("trades, accounts, categories, merchants and rules", () => {
    const t = parseTradesTable(
      [
        ["Date", "Account", "Ticker", "Qty", "Price", "Fee", "Side"],
        ["2026-01-02", "Demat", "INFY", "10", "1,500.50", "20", "buy"],
        ["2026-02-02", "Demat", "INFY", "4", "1600", "", "sell"],
        ["2026-02-03", "Demat", "", "4", "1600", "", "sell"],
      ],
      { currency: "INR" },
    );
    expect(t.trades.map((x) => x.qty)).toEqual(["10", "-4"]);
    expect(t.trades[0]).toMatchObject({ price: "1500.50", feeMinor: 2_000n });
    expect(t.warnings).toHaveLength(1);

    const a = parseAccountsTable(
      [
        ["Name", "Type", "Currency", "Balance"],
        ["HDFC Savings", "Savings", "INR", "1,25,000.50"],
        ["Card", "credit card", "INR", "-5000"],
      ],
      { currency: "INR" },
    );
    expect(a.accounts.map((x) => `${x.kind}:${x.balanceMinor}`)).toEqual([
      "bank:12500050",
      "credit_card:-500000",
    ]);

    const c = parseCategoriesTable([
      ["Name", "Parent", "Kind", "Color"],
      ["Dining", "Food", "expense", "#ff0000"],
      ["Salary", "", "income", "x"],
    ]);
    expect(c.categories[0]).toMatchObject({ parent: "Food", kind: "expense", color: "#ff0000" });
    expect(c.categories[1]).toMatchObject({ kind: "income", color: "" });

    const m = parseMerchantsTable([
      ["Name", "Website"],
      ["Swiggy", "swiggy.com"],
    ]);
    expect(m.merchants[0]?.websiteUrl).toBe("swiggy.com");

    const r = parseRulesTable([
      ["name", "conditions", "actions", "active"],
      [
        "Food",
        '{"match":"all","items":[{"field":"payee","op":"contains","value":"swiggy"}]}',
        '[{"type":"set_category","categoryId":"x"}]',
        "true",
      ],
      ["Bad", "{oops", "[]", "true"],
    ]);
    expect(r.rules).toHaveLength(1);
    expect(r.warnings).toHaveLength(1);
  });
});

describe("PDF statement text", () => {
  const text = [
    "HDFC BANK  Statement of Account",
    "Date      Narration                    Withdrawal    Deposit     Balance",
    "01/04/26  UPI-SWIGGY-ORDER-1           450.00                    99,550.00",
    "02/04/26  SALARY APRIL                               50,000.00   1,49,550.00",
    "03 Apr 2026 UPI-AMAZON-PAY            1,299.00                  1,48,251.00",
    "Page 1 of 2",
  ].join("\n");

  it("finds dated lines and takes each amount's direction from the running balance", () => {
    const s = parsePdfStatementText(text, { currency: "INR", dateOrder: "dmy" });
    expect(s.transactions).toHaveLength(3);
    expect(s.transactions[1]).toMatchObject({ date: "2026-04-02", amountMinor: 5_000_000n });
    expect(s.transactions[2]).toMatchObject({ date: "2026-04-03", amountMinor: -129_900n });
    expect(s.warnings.join(" ")).toMatch(/check every row/i);
  });

  it("tells the user when there is no text to read", () => {
    expect(parsePdfStatementText("", { currency: "INR" }).warnings.join(" ")).toMatch(/scan or a photo/);
  });
});

describe("ISIN in a trades file", () => {
  it("keeps a valid ISIN, and drops a mistyped one with a warning instead of trusting it", () => {
    const t = parseTradesTable(
      [
        ["Date", "Account", "Ticker", "ISIN", "Qty", "Price"],
        ["2026-01-02", "Demat", "RELIANCE", "ine002a01018", "5", "2900"],
        ["2026-01-03", "Demat", "RELIANCE", "INE002A01019", "5", "2900"],
        ["2026-01-04", "Demat", "TCS", "", "1", "4000"],
      ],
      { currency: "INR" },
    );
    expect(t.trades.map((x) => x.isin)).toEqual(["INE002A01018", "", ""]);
    expect(t.warnings.join(" ")).toMatch(/INE002A01019.*not a valid ISIN/);
  });
});
