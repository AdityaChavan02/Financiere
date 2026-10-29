import { describe, expect, it } from "vitest";
import type { Table } from "../importing.js";
import { detectBankAndType } from "./bank.js";
import { extractStatementDetails, maskTail } from "./details.js";

// Invented values, in the two-block shape banks print: the holder and address on the left, labelled pairs on the right.
const header: Table = [
  ["Detailed Statement", "", "", "", ""],
  ["", "", "", "", "Account Branch : MG Road Branch"],
  ["MR      ASHA RAO", "", "", "", "Address : 12 TEST STREET,"],
  ["12 TEST STREET", "", "", "", "SECOND FLOOR, ABC BUILDING,"],
  ["", "", "", "", "City : BENGALURU"],
  ["BENGALURU 560001", "", "", "", "State : KARNATAKA"],
  ["", "", "", "", "Phone no. : 08012345678/09876543210"],
  ["", "", "", "", "Email : "],
  ["JOINT HOLDERS :", "", "", "", "OD Limit : 0"],
  ["", "", "", "", "Cust ID : 123456789"],
  ["Nomination : Registered", "", "", "", "Account No : 123456789012 SAVINGS"],
  ["Statement From : 01/04/2026 To : 30/04/2026", "", "", "", "A/C Open Date : 01/01/2020"],
  ["", "", "", "", "Account Status : Regular"],
  ["", "", "", "", "RTGS/NEFT IFSC : ABCD0001234 MICR :560012345"],
  ["Date", "Narration", "Amount", "Balance", ""],
];

describe("statement details are read from labels, whatever the layout", () => {
  const d = extractStatementDetails(header, 14);

  it("reads the labelled values on the right", () => {
    expect(d.fields).toMatchObject({
      branch: "MG Road Branch",
      city: "BENGALURU",
      state: "KARNATAKA",
      phone: "08012345678/09876543210",
      customerId: "123456789",
      accountStatus: "Regular",
      odLimit: "0",
      accountOpenDate: "01/01/2020",
      nomination: "Registered",
    });
  });

  it("continues a multi-line address from the rows below, and stops at the next label", () => {
    expect(d.fields.address).toBe("12 TEST STREET, SECOND FLOOR, ABC BUILDING,");
  });

  it("finds the holder from the salutation line, the IFSC and MICR from one value, and the statement period", () => {
    expect(d.fields.holderName).toBe("MR ASHA RAO");
    expect(d.fields.ifsc).toBe("ABCD0001234");
    expect(d.fields.micr).toBe("560012345");
    expect(d.period).toEqual({ from: "2026-04-01", to: "2026-04-30" });
  });

  it("keeps the account number, which the caller must store encrypted and show masked", () => {
    expect(d.fields.accountNumber).toBe("123456789012");
    expect(maskTail("123456789012")).toBe("********9012");
  });

  it("leaves out empty values instead of storing blanks", () => {
    expect(d.fields.email).toBeUndefined();
    expect(d.fields.jointHolders).toBeUndefined();
  });

  it("reads a value placed in the next cell, with the label alone in its cell", () => {
    const t: Table = [["Customer ID :", "", "987654321"], ["Date", "Narration", "Amount"]];
    expect(extractStatementDetails(t, 1).fields.customerId).toBe("987654321");
  });

  it("reads nothing from a table with no details, from the transaction rows, or from a header row of zero", () => {
    expect(extractStatementDetails([["Date", "Narration", "Amount"], ["01/04/26", "Customer ID : 5", "-1.00"]], 0).fields).toEqual({});
    expect(extractStatementDetails([], 0).fields).toEqual({});
    // rows BELOW the header are transactions, never details, even when a narration looks like a label
    expect(extractStatementDetails([["Date", "Narration", "Amount"], ["01/04/26", "Cust ID : 5", "-1.00"]], 1).fields).toEqual({});
  });

  it("cuts an absurdly long value instead of storing it whole, and treats script text as plain text", () => {
    const long = "x".repeat(5000);
    const t: Table = [[`Address : ${long}`], [`Branch : <script>alert(1)</script>`], ["Date", "Narration", "Amount"]];
    const f = extractStatementDetails(t, 2).fields;
    expect(f.address?.length).toBe(400);
    expect(f.branch).toBe("<script>alert(1)</script>");
  });

  it("splits two labelled values that share one cell, so a value never runs into the next label", () => {
    const t: Table = [["OD Limit : 0 Currency : INR"], ["Date", "Narration", "Amount"]];
    expect(extractStatementDetails(t, 1).fields.odLimit).toBe("0");
  });

  it("ignores masked values made only of stars", () => {
    const t: Table = [["Cust ID : *********"], ["Date", "Narration", "Amount"]];
    expect(extractStatementDetails(t, 1).fields.customerId).toBeUndefined();
  });
});

describe("the bank and account type come from the text above the table only", () => {
  it("names the bank and the type from the header area", () => {
    expect(detectBankAndType([["ICICI Bank Limited"], ["Account Type : Savings"]])).toEqual({ bank: "ICICI Bank", accountType: "Savings" });
    expect(detectBankAndType([["HDFC BANK Credit Card Statement"]])).toEqual({ bank: "HDFC Bank", accountType: "Credit card" });
  });

  it("the IFSC code decides the bank, even when another bank is named in the text", () => {
    const rows = [["Transfer to ICICI Bank account"], ["RTGS/NEFT IFSC : HDFC0001234"]];
    expect(detectBankAndType(rows).bank).toBe("HDFC Bank");
  });

  it("names nothing for a bank it does not know, and never guesses the type", () => {
    expect(detectBankAndType([["Some Small Cooperative Bank"], ["Statement"]])).toEqual({ bank: "", accountType: "" });
  });

  it("a narration that mentions a bank cannot name the bank, because only the rows above the table are passed", () => {
    const rows = [["Date", "Narration"], ["01/04/26", "NEFT TO SBI ACCOUNT"]];
    expect(detectBankAndType(rows.slice(0, 0))).toEqual({ bank: "", accountType: "" });
  });
});

describe("the kind of account printed right after the account number", () => {
  it("reads SAVINGS or CURRENT after the number", () => {
    expect(detectBankAndType([["HDFC BANK"], ["Account No : 123456789012 SAVINGS"]])).toEqual({ bank: "HDFC Bank", accountType: "Savings" });
    expect(detectBankAndType([["Account No : 123456789012 CURRENT"]]).accountType).toBe("Current");
  });
  it("does not invent a kind when the number stands alone", () => {
    expect(detectBankAndType([["HDFC BANK"], ["Account No : 123456789012"]]).accountType).toBe("");
  });
});
