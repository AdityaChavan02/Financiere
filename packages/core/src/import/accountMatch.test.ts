import { describe, expect, it } from "vitest";
import { accountEnding, groupStatements, type KnownAccount, type StatementIdentity } from "./accountMatch.js";

const st = (id: string, bank: string, accountType: string, ending: string | null): StatementIdentity => ({ id, bank, accountType, ending });
const acct = (id: string, name: string, institution: string, accountType: string, last4: string | null): KnownAccount => ({
  id,
  name,
  institution,
  accountType,
  last4,
});

describe("the last four characters of an account number", () => {
  it("are read from the formats banks print", () => {
    expect(accountEnding("50100123456789")).toBe("6789");
    expect(accountEnding("1234 5678 9012 3456")).toBe("3456");
    expect(accountEnding("XXXXXXXX6900")).toBe("6900");
  });
  it("are null when the number is missing, too short, or only mask characters", () => {
    expect(accountEnding("")).toBeNull();
    expect(accountEnding(undefined)).toBeNull();
    expect(accountEnding("123")).toBeNull();
    expect(accountEnding("************")).toBeNull();
  });
});

describe("statements are grouped into accounts without being asked", () => {
  it("fifteen statements of one account become one account", () => {
    const many = Array.from({ length: 15 }, (_, i) => st(`s${i}`, "HDFC Bank", "Savings", "6900"));
    const groups = groupStatements(many);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.statementIds).toHaveLength(15);
    expect(groups[0]?.needsCheck).toBe(false);
  });

  it("two endings at one bank stay two accounts: the bank alone never merges accounts", () => {
    const groups = groupStatements([st("a", "HDFC Bank", "Savings", "6900"), st("b", "HDFC Bank", "Savings", "1111")]);
    expect(groups).toHaveLength(2);
  });

  it("a credit card is not merged with a savings account that ends the same way", () => {
    const groups = groupStatements([st("a", "HDFC Bank", "Savings", "6900"), st("b", "HDFC Bank", "Credit card", "6900")]);
    expect(groups).toHaveLength(2);
  });

  it("the same ending at two different banks stay two accounts", () => {
    expect(groupStatements([st("a", "HDFC Bank", "Savings", "6900"), st("b", "ICICI Bank", "Savings", "6900")])).toHaveLength(2);
  });

  it("a statement with no printed account number is flagged, with the reason, and not merged with one that has a number", () => {
    const groups = groupStatements([st("a", "HDFC Bank", "Savings", "6900"), st("b", "HDFC Bank", "Savings", null)]);
    expect(groups).toHaveLength(2);
    const noNumber = groups.find((g) => g.ending === null);
    expect(noNumber?.needsCheck).toBe(true);
    expect(noNumber?.reason).toMatch(/does not print an account number/);
  });

  it("a statement with a number but no recognised bank is flagged, not silently attached", () => {
    const g = groupStatements([st("a", "", "", "6900")]);
    expect(g[0]?.needsCheck).toBe(true);
    expect(g[0]?.reason).toMatch(/which bank/);
  });
});

describe("matching to accounts already in the household", () => {
  const savings = acct("acc-1", "HDFC Savings", "HDFC Bank", "Savings", "6900");

  it("a clear match by ending, bank and type is made without asking", () => {
    const g = groupStatements([st("a", "HDFC Bank", "Savings", "6900")], [savings]);
    expect(g[0]).toMatchObject({ existingAccountId: "acc-1", needsCheck: false });
  });

  it("an account the person recorded without a bank still matches by its last four digits and type", () => {
    const g = groupStatements([st("a", "HDFC Bank", "Savings", "6900")], [acct("acc-2", "My account", "", "", "6900")]);
    expect(g[0]?.existingAccountId).toBe("acc-2");
  });

  it("a different bank with the same ending is not matched", () => {
    const g = groupStatements([st("a", "ICICI Bank", "Savings", "6900")], [savings]);
    expect(g[0]?.existingAccountId).toBeNull();
  });

  it("two of the person's accounts that fit are not chosen for them", () => {
    const g = groupStatements(
      [st("a", "HDFC Bank", "Savings", "6900")],
      [savings, acct("acc-3", "HDFC Joint", "HDFC Bank", "Savings", "6900")],
    );
    expect(g[0]).toMatchObject({ existingAccountId: null, needsCheck: true });
  });

  it("with no number printed, a lone account of the same bank and type is proposed but still flagged to check", () => {
    const g = groupStatements([st("a", "HDFC Bank", "Savings", null)], [savings]);
    expect(g[0]).toMatchObject({ existingAccountId: "acc-1", needsCheck: true });
    expect(g[0]?.reason).toMatch(/probably your HDFC Savings/);
  });
});

describe("a statement that does not say what kind of account it is", () => {
  it("is flagged so the person chooses, unless it matches an account they already have", () => {
    expect(groupStatements([st("a", "HDFC Bank", "", "6900")])[0]).toMatchObject({ needsCheck: true });
    expect(groupStatements([st("a", "HDFC Bank", "", "6900")])[0]?.reason).toMatch(/kind of account/);
    const mine = acct("acc-1", "HDFC Savings", "HDFC Bank", "Savings", "6900");
    expect(groupStatements([st("a", "HDFC Bank", "", "6900")], [mine])[0]).toMatchObject({ existingAccountId: "acc-1", needsCheck: false });
  });
});
