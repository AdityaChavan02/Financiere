import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bankLogo } from "./banks.js";

describe("bankLogo", () => {
  it("finds the bank in the names people actually type", () => {
    expect(bankLogo("HDFC Bank")).toBe("/banks/hdfc.svg");
    expect(bankLogo("hdfc savings")).toBe("/banks/hdfc.svg");
    expect(bankLogo("ICICI Amazon card")).toBe("/banks/icici.svg");
    expect(bankLogo("Axis")).toBe("/banks/axis.svg");
    expect(bankLogo("Punjab & Sind Bank")).toBe("/banks/psb.svg");
    expect(bankLogo("AU Small Finance Bank")).toBe("/banks/ausfb.svg");
  });

  it("does not mix up banks whose names contain another's", () => {
    expect(bankLogo("State Bank of India")).toBe("/banks/sbi.svg");
    expect(bankLogo("SBI Salary")).toBe("/banks/sbi.svg");
    expect(bankLogo("Bank of India")).toBe("/banks/boi.svg");
    expect(bankLogo("Central Bank of India")).toBe("/banks/cbi.svg");
    expect(bankLogo("Union Bank of India")).toBe("/banks/ubi.svg");
    expect(bankLogo("Indian Bank")).toBe("/banks/indian.svg");
    expect(bankLogo("Indian Overseas Bank")).toBe("/banks/iob.svg");
  });

  it("shows nothing for a name it does not know, instead of a wrong bank", () => {
    expect(bankLogo("Other / not listed")).toBeNull();
    expect(bankLogo("Wallet")).toBeNull();
    expect(bankLogo("")).toBeNull();
  });

  it("every logo it can return is a real file", () => {
    const dir = join(process.cwd(), "public", "banks");
    const files = new Set(readdirSync(dir));
    for (const name of [
      "State Bank of India",
      "Central Bank of India",
      "Union Bank of India",
      "Bank of India",
      "HDFC",
      "ICICI",
      "Axis",
      "Kotak",
      "Bank of Baroda",
      "PNB",
      "Canara",
      "Indian Overseas",
      "Indian Bank",
      "IndusInd",
      "IDFC",
      "Yes Bank",
      "Federal Bank",
      "AU Small Finance",
      "IDBI",
      "UCO",
      "Bank of Maharashtra",
      "Punjab and Sind",
      "RBL",
      "Bandhan",
    ]) {
      const logo = bankLogo(name);
      expect(logo, name).not.toBeNull();
      expect(files.has((logo as string).replace("/banks/", "")), name).toBe(true);
    }
  });
});
