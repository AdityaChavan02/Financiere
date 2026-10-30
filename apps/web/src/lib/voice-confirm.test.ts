import { describe, expect, it } from "vitest";
import {
  confirmationFor,
  spokenAmount,
  spokenConfirmation,
  spokenNumber,
  spokenPayee,
} from "./voice-confirm";

const tx = (amountMinor: unknown, payee?: unknown) => ({
  action: "transaction.create",
  input: { amountMinor, payee },
});

describe("the amount that is read out", () => {
  it("is the amount on the card, in whole units with paise only when there are some", () => {
    expect(spokenNumber("-45000")).toBe("450");
    expect(spokenNumber("45050")).toBe("450.50");
    expect(spokenNumber("5")).toBe("0.05");
    expect(spokenNumber(12345600)).toBe("123456");
  });
  it("is nothing when it is not a plain number of minor units", () => {
    for (const bad of ["", "abc", "12.5", "1e9", undefined, null, "-"]) expect(spokenNumber(bad)).toBeNull();
  });
  it("names the currency, and says nothing for one it does not know", () => {
    expect(spokenAmount("-45000", "INR")).toBe("450 rupees");
    expect(spokenAmount("5000", "usd")).toBe("50 dollars");
    expect(spokenAmount("5000", "JPY")).toBeNull();
    expect(spokenAmount("5000", null)).toBeNull();
  });
});

describe("the payee that is read out", () => {
  it("keeps an ordinary name and trims a long one", () => {
    expect(spokenPayee("  Coffee   House ")).toBe("Coffee House");
    expect(spokenPayee("A".repeat(60))?.length).toBe(40);
  });
  it("leaves out anything that could be an account or card number", () => {
    expect(spokenPayee("HDFC 12345678")).toBeNull();
    expect(spokenPayee("Card xxxx")).toBeNull();
    expect(spokenPayee("****")).toBeNull();
    expect(spokenPayee("")).toBeNull();
    expect(spokenPayee(42)).toBeNull();
  });
});

describe("the spoken confirmation of a card", () => {
  it("asks about spending and income in plain words", () => {
    expect(confirmationFor(tx("-45000", "Coffee House"), "INR")).toBe(
      "Record 450 rupees spent at Coffee House. Accept?",
    );
    expect(confirmationFor(tx("100000", "Asha"), "INR")).toBe(
      "Record 1000 rupees received from Asha. Accept?",
    );
    expect(confirmationFor(tx("-45000"), "INR")).toBe("Record 450 rupees spent. Accept?");
  });
  it("says nothing specific when the amount or currency is unknown", () => {
    expect(confirmationFor(tx("-45000", "x"), null)).toBeNull();
    expect(confirmationFor(tx("oops", "x"), "INR")).toBeNull();
    expect(confirmationFor({ action: "budget.set", input: {} }, "INR")).toBeNull();
  });
  it("falls back to pointing at the card, and says how many when there are several", () => {
    const inr = () => "INR";
    expect(spokenConfirmation([], inr)).toBe("");
    expect(spokenConfirmation([tx("-45000", "Coffee House")], inr)).toBe(
      "Record 450 rupees spent at Coffee House. Accept?",
    );
    expect(spokenConfirmation([{ action: "budget.set", input: {} }], inr)).toMatch(/Check the card/);
    expect(spokenConfirmation([tx("-100"), tx("-200")], inr)).toMatch(/2 changes/);
  });
});
