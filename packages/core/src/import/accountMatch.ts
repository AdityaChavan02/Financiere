/**
 * Which account does each uploaded statement belong to? Statements are grouped by what they say about themselves (bank,
 * kind of account, the last four characters of the account number), so ten files for one account become one account and
 * two accounts stay two. Nothing here is guessed: when a statement does not say enough, the group is marked "please
 * check" and the person is shown why. Two accounts are never merged on the bank alone.
 */

export interface StatementIdentity {
  id: string;
  bank: string;
  /** "Savings", "Credit card" ... or "" when the statement does not say */
  accountType: string;
  /** the last four characters of the account number printed on the statement, or null */
  ending: string | null;
}

export interface KnownAccount {
  id: string;
  name: string;
  /** the bank or provider the person recorded, or "" */
  institution: string;
  /** "Savings", "Credit card" ..., or "" */
  accountType: string;
  /** the last four digits the person recorded, or null */
  last4: string | null;
}

export interface AccountGroup {
  /** stable for the same identity, so the screen keeps its place when files are added */
  key: string;
  bank: string;
  accountType: string;
  ending: string | null;
  statementIds: string[];
  /** the account already in the household that these statements belong to, when it is clear */
  existingAccountId: string | null;
  /** true when a person should look before anything is imported */
  needsCheck: boolean;
  /** the reason, in a sentence, when needsCheck is true */
  reason: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The last four characters of an account number as printed ("XXXXXXXX6900", "50100123456789", "1234 5678 9012 3456"). */
export function accountEnding(accountNumber: string | undefined | null): string | null {
  if (!accountNumber) return null;
  const compact = accountNumber.replace(/[^A-Za-z0-9]/g, "");
  if (compact.length < 4) return null;
  const tail = compact.slice(-4);
  // a tail that is all mask characters says nothing
  return /^[Xx*]+$/.test(tail) ? null : tail.toUpperCase();
}

export function groupStatements(
  statements: readonly StatementIdentity[],
  accounts: readonly KnownAccount[] = [],
): AccountGroup[] {
  const groups = new Map<string, AccountGroup>();
  for (const s of statements) {
    // the account number ending is the strong signal; the type keeps a card from joining a savings account
    const key = [norm(s.bank), norm(s.accountType), s.ending ?? "no-ending"].join("|");
    const g = groups.get(key);
    if (g) g.statementIds.push(s.id);
    else
      groups.set(key, {
        key,
        bank: s.bank,
        accountType: s.accountType,
        ending: s.ending,
        statementIds: [s.id],
        existingAccountId: null,
        needsCheck: false,
        reason: null,
      });
  }

  for (const g of groups.values()) {
    const sameBank = (a: KnownAccount) => a.institution === "" || g.bank === "" || norm(a.institution) === norm(g.bank);
    const sameType = (a: KnownAccount) => a.accountType === "" || g.accountType === "" || norm(a.accountType) === norm(g.accountType);

    if (g.accountType === "" && g.ending !== null && g.bank !== "" && !accounts.some((a) => a.last4 !== null && a.last4.toUpperCase() === g.ending && sameBank(a))) {
      g.needsCheck = true;
      g.reason = "The statement does not say what kind of account this is. Choose the type.";
    }
    if (g.ending !== null) {
      const hits = accounts.filter((a) => a.last4 !== null && a.last4.toUpperCase() === g.ending && sameBank(a) && sameType(a));
      if (hits.length === 1) g.existingAccountId = (hits[0] as KnownAccount).id;
      else if (hits.length > 1) {
        g.needsCheck = true;
        g.reason = "More than one of your accounts ends the same way. Choose which one this is.";
      }
      if (g.bank === "" && g.existingAccountId === null && !g.needsCheck) {
        g.needsCheck = true;
        g.reason = "The statement does not say which bank it is from. Choose the bank.";
      }
    } else {
      // no account number printed: a lone account of the same bank and type is a likely home, but only to be checked
      g.needsCheck = true;
      const likely = g.bank === "" ? [] : accounts.filter((a) => a.institution !== "" && norm(a.institution) === norm(g.bank) && sameType(a));
      if (likely.length === 1) {
        g.existingAccountId = (likely[0] as KnownAccount).id;
        g.reason = `The statement does not print an account number. It is probably your ${(likely[0] as KnownAccount).name}: please check.`;
      } else g.reason = "The statement does not print an account number, so we cannot tell which account it is. Please check.";
    }
  }
  return [...groups.values()];
}
