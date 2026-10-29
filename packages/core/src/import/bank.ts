/**
 * The bank and the kind of account a statement says it is, read from the text printed ABOVE the transaction table.
 * This only labels the account for the person; it never decides how the file is read (the layout comes from the data
 * and its arithmetic, never from a bank's name). A bank that is not in the list is simply not named.
 */
import type { Cell } from "../importing.js";

export const STATEMENT_BANKS: readonly (readonly [string, RegExp])[] = [
  ["State Bank of India", /\b(?:state bank of india|sbi)\b/i],
  ["HDFC Bank", /\bhdfc\b/i],
  ["ICICI Bank", /\bicici\b/i],
  ["Axis Bank", /\baxis bank\b/i],
  ["Kotak Mahindra Bank", /\bkotak\b/i],
  ["Bank of Baroda", /\bbank of baroda\b|\bbob\b/i],
  ["Punjab National Bank", /\bpunjab national bank\b|\bpnb\b/i],
  ["Canara Bank", /\bcanara bank\b/i],
  ["Union Bank of India", /\bunion bank of india\b/i],
  ["Indian Overseas Bank", /\bindian overseas bank\b/i],
  ["Indian Bank", /\bindian bank\b/i],
  ["Bank of India", /\bbank of india\b/i],
  ["IndusInd Bank", /\bindus ?ind\b/i],
  ["IDFC FIRST Bank", /\bidfc(?: first)?\b/i],
  ["Yes Bank", /\byes bank\b/i],
  ["Federal Bank", /\bfederal bank\b/i],
  ["AU Small Finance Bank", /\bau small finance\b/i],
  ["IDBI Bank", /\bidbi bank\b/i],
  ["Central Bank of India", /\bcentral bank of india\b/i],
  ["UCO Bank", /\buco bank\b/i],
  ["Bank of Maharashtra", /\bbank of maharashtra\b/i],
  ["Punjab & Sind Bank", /\bpunjab.{0,3}sind bank\b/i],
  ["RBL Bank", /\brbl bank\b/i],
  ["Bandhan Bank", /\bbandhan bank\b/i],
];

export type DetectedAccountType = "Credit card" | "Fixed deposit" | "Demat" | "Current" | "Savings" | "Loan" | "";

export interface DetectedAccount {
  bank: string;
  accountType: DetectedAccountType;
}

const flat = (rows: readonly (readonly Cell[])[]) =>
  rows
    .slice(0, 40)
    .flat()
    .map((c) => String(c ?? ""))
    .join(" ");

/** The first four letters of an IFSC code identify the bank (RBI's scheme), so a printed IFSC settles the bank. */
const IFSC_BANKS: Readonly<Record<string, string>> = {
  SBIN: "State Bank of India",
  HDFC: "HDFC Bank",
  ICIC: "ICICI Bank",
  UTIB: "Axis Bank",
  KKBK: "Kotak Mahindra Bank",
  BARB: "Bank of Baroda",
  PUNB: "Punjab National Bank",
  CNRB: "Canara Bank",
  UBIN: "Union Bank of India",
  IOBA: "Indian Overseas Bank",
  IDIB: "Indian Bank",
  BKID: "Bank of India",
  INDB: "IndusInd Bank",
  IDFB: "IDFC FIRST Bank",
  YESB: "Yes Bank",
  FDRL: "Federal Bank",
  AUBL: "AU Small Finance Bank",
  IBKL: "IDBI Bank",
  CBIN: "Central Bank of India",
  UCBA: "UCO Bank",
  MAHB: "Bank of Maharashtra",
  PSIB: "Punjab & Sind Bank",
  RATN: "RBL Bank",
  BDBL: "Bandhan Bank",
};

/** Pass only the rows above the table header, so a transaction narration can never name the bank. */
export function detectBankAndType(rowsAboveHeader: readonly (readonly Cell[])[]): DetectedAccount {
  const t = flat(rowsAboveHeader);
  const ifsc = /\b([A-Z]{4})0[A-Z0-9]{6}\b/.exec(t.toUpperCase());
  const bank = (ifsc && IFSC_BANKS[ifsc[1] as string]) || (STATEMENT_BANKS.find(([, re]) => re.test(t))?.[0] ?? "");
  // some banks print the kind right after the account number: "Account No : 123456789012 SAVINGS"
  const after = /\b(?:a\/c|account)\s*(?:no|number)\.?\s*:?\s*[A-Za-z0-9-]{6,}\s+(savings|current)\b/i.exec(t)?.[1]?.toLowerCase();
  const kind = (labelled: string, loose: string) =>
    new RegExp(`\\b(?:account\\s*type|a\\/c\\s*type)\\s*[:\\-]?\\s*(?:${labelled})\\b|\\b(?:${loose})\\b`, "i").test(t);
  const accountType: DetectedAccountType = after === "savings"
    ? "Savings"
    : after === "current"
      ? "Current"
      : kind("credit\\s*card|card", "credit card|card statement")
    ? "Credit card"
    : kind("fixed deposit|term deposit|fd", "fixed deposit|term deposit|fd account")
      ? "Fixed deposit"
      : /\b(?:demat|brokerage)\b/i.test(t)
        ? "Demat"
        : kind("current|ca", "current account|business account")
          ? "Current"
          : kind("savings?|sb", "savings account|saving account|savings bank")
            ? "Savings"
            : kind("loan", "loan account|loan statement")
              ? "Loan"
              : "";
  return { bank, accountType };
}
