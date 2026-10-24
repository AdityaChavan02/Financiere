import { describe, expect, it } from "vitest";
import { cleanPayee, describeNarration } from "./payee.js";

/** [narration, rail, counterparty, merchantKey, kind] — invented references, real shapes. */
const SHAPES: [string, string, string, string, string][] = [
  ["UPI-SWIGGY-swiggy@ybl-123456789012-PAYMENT", "upi", "Swiggy", "swiggy", "merchant"],
  ["UPI/DR/412345678901/ZOMATO/YESB/zomato@yesbank", "upi", "Zomato", "zomato", "merchant"],
  ["POS 437551XXXXXX1234 AMAZON PAY INDIA", "pos", "Amazon Pay India", "amazon", "merchant"],
  ["NACH-DR-LIC OF INDIA", "nach", "LIC Of India", "lic", "merchant"],
  ["ATM-CASH WDL-PUNE", "atm", "ATM Cash Withdrawal", "atm-cash", "cash"],
  ["ATM WDL/ATW-123456-MG ROAD BANGALORE", "atm", "ATM Cash Withdrawal", "atm-cash", "cash"],
  ["BIL/BPAY/BESCOM", "bbps", "Bescom", "bescom", "merchant"],
  ["IMPS-412345678901-RAHUL SHARMA-HDFC", "imps", "Rahul Sharma", "p-rahulsharma", "person"],
  ["IMPS/P2A/412345678901/RAHUL SHARMA/HDFC", "imps", "Rahul Sharma", "p-rahulsharma", "person"],
  ["ACH D- TATA CAPITAL-1234567890", "ach", "Tata Capital", "lenders", "merchant"],
  ["MOB RECHARGE JIO", "other", "Jio", "jio", "merchant"],
  ["INT.PD:01-04-2026 TO 30-06-2026", "other", "Bank Interest", "bank-interest", "bank"],
  ["SMS CHARGES", "other", "SMS Charges", "bankcharges", "merchant"],
  ["GST @18%", "other", "GST", "gst", "bank"],
  ["Paytm Wallet", "other", "Paytm Wallet", "wallet", "merchant"],
  ["SWIGGY BANGALORE IN", "other", "Swiggy", "swiggy", "merchant"],
];

describe("describeNarration reads each rail's shape", () => {
  for (const [text, rail, who, key, kind] of SHAPES) {
    it(text, () => {
      const info = describeNarration(text);
      expect(info.rail).toBe(rail);
      expect(info.counterparty).toBe(who);
      expect(info.merchantKey).toBe(key);
      expect(info.kind).toBe(kind);
    });
  }

  it("a salary credit names the employer, not the word salary", () => {
    const info = describeNarration("NEFT-HDFCN52026123-ACME PAYROLL-SALARY");
    expect(info.rail).toBe("neft");
    expect(info.counterparty).toBe("Acme Payroll");
    expect(info.merchantKey).toBe("acmepayroll");
    expect(info.text).toContain("salary");
  });

  it("a payment from a wallet app that is cut short names nobody, instead of 'Ph'", () => {
    const info = describeNarration("Payment from Ph");
    expect(info).toMatchObject({ counterparty: "", merchantKey: "", direction: "credit", rail: "upi" });
  });

  it("the same merchant gets the same key whichever bank wrote the line", () => {
    const keys = new Set(
      [
        "UPI-SWIGGY-swiggy@ybl-123456789012-PAYMENT",
        "UPI/DR/412345678901/SWIGGY LIMITED/YESB/swiggy@ybl",
        "POS 437551XXXXXX1234 SWIGGY BANGALORE IN",
        "BUNDL TECHNOLOGIES PVT LTD",
        "swiggy@icici",
        "SWIGGY INSTAMART".replace("INSTAMART", ""),
      ].map((t) => describeNarration(t).merchantKey),
    );
    expect([...keys]).toEqual(["swiggy"]);
  });

  it("the same person gets the same key on UPI, IMPS and NEFT", () => {
    const keys = new Set(
      [
        "UPI-RAHUL SHARMA-rahul@okhdfc-412345678901-Rent",
        "IMPS-412345678901-RAHUL SHARMA-HDFC",
        "NEFT-SBIN123456789-RAHUL SHARMA-RENT",
      ].map((t) => describeNarration(t).merchantKey),
    );
    expect([...keys]).toEqual(["p-rahulsharma"]);
  });

  it("direction hints come from the words", () => {
    expect(describeNarration("UPI/DR/412345678901/ZOMATO/YESB").direction).toBe("debit");
    expect(describeNarration("UPI/CR/412345678901/RAHUL SHARMA/YESB").direction).toBe("credit");
    expect(describeNarration("ACH C- ACME LTD-DIVIDEND").direction).toBe("credit");
    expect(describeNarration("REFUND AMAZON").direction).toBe("credit");
  });

  it("never returns an empty counterparty for text that names a payee, and never throws on odd input", () => {
    for (const t of ["", "   ", "---", "123456789", "UPI", "@", "NEFT-DR", "%%%", "हिन्दी"])
      expect(() => describeNarration(t)).not.toThrow();
    expect(cleanPayee("Payment from Ph").length).toBeGreaterThan(0);
  });
});
