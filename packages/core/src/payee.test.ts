import { describe, expect, it } from "vitest";
import { cleanPayee } from "./payee.js";

describe("cleanPayee", () => {
  it.each([
    ["UPI-SWIGGY-ORDER-1", "Swiggy"],
    ["UPI/DR/403812345678/ZOMATO LTD/HDFC/zomato@hdfc/Payment", "Zomato Ltd"],
    ["UPI-AMAZON-PAY-8123456789@apl-AMAZONPAY", "Amazon"],
    ["NEFT-HDFCN52026123-ACME CORP-SALARY", "Acme Corp"],
    ["IMPS-412345678901-RAVI KUMAR-HDFC-XXXXXX1234-LOAN", "Ravi Kumar"],
    ["POS 4829XXXXXXXX1234 BIG BAZAAR MUMBAI", "Big Bazaar Mumbai"],
    ["ATM-CASH WITHDRAWAL-SBIN0001234", "ATM Cash Withdrawal"],
    ["swiggy@ybl", "Swiggy"],
    ["ELECTRICITY BILL", "Electricity Bill"],
    ["Blue Tokai Coffee", "Blue Tokai Coffee"],
    ["UPI-GOOGLEPAY-9876543210@okaxis-Dinner", "Dinner"],
    ["ACH D- LIC OF INDIA-1234567890", "LIC Of India"],
    ["UPI-GADGET-HUB-1", "Gadget Hub"],
    ["UPI-RAMESH-KUMAR-9876543210", "Ramesh Kumar"],
    ["UPI-SWIGGY-swiggy@ybl-YESB0YBLUPI-123456789012-Payment", "Swiggy"],
    ["", ""],
  ])("%s -> %s", (raw, expected) => {
    expect(cleanPayee(raw)).toBe(expected);
  });

  it("never returns an empty name for a non-empty narration", () => {
    for (const raw of ["UPI", "123456789", "NEFT-DR", "---"])
      expect(cleanPayee(raw).length).toBeGreaterThan(0);
  });

  it("leaves a mixed-case name as written", () => {
    expect(cleanPayee("Dr. Mehta's Clinic")).toBe("Dr. Mehta's Clinic");
  });
});
