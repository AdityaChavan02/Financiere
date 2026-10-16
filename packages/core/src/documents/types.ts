import type { OcrDocument } from "./ocr.js";

export type DocKind =
  | "receipt"
  | "bill"
  | "invoice"
  | "policy"
  | "lease"
  | "payslip"
  | "statement"
  | "identity"
  | "other";

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  receipt: "Receipt",
  bill: "Bill",
  invoice: "Invoice",
  policy: "Insurance policy",
  lease: "Rent or lease agreement",
  payslip: "Salary slip",
  statement: "Bank or card statement",
  identity: "Identity document",
  other: "Other document",
};

/** A value read from the document, how sure we are of it (0 to 1), and the line it came from. */
export interface Field<T> {
  value: T;
  confidence: number;
  line: number | null;
}

/** Whether the figures on the document add up. A document that does not tally is shown with a caution, not refused. */
export interface Tally {
  status: "ok" | "mismatch" | "unchecked";
  /** what the parts should add to */
  expectedMinor: bigint | null;
  /** what the document says */
  foundMinor: bigint | null;
  differenceMinor: bigint | null;
  message: string;
}

export const UNCHECKED: Tally = {
  status: "unchecked",
  expectedMinor: null,
  foundMinor: null,
  differenceMinor: null,
  message: "There was not enough on the document to check that the figures add up.",
};

export interface Classification {
  kind: DocKind;
  /** 0 to 1 */
  confidence: number;
  /** the other kinds it could be, best first */
  alternatives: { kind: DocKind; score: number }[];
  reasons: string[];
}

export interface UnderstandOptions {
  /** today in the household's zone, for reading two-digit years and checking dates */
  today: string;
  /** minor-unit exponent of the household currency (2 for INR) */
  exponent?: number;
}

export interface ReceiptItem {
  name: string;
  qty: number | null;
  amountMinor: bigint;
  line: number;
}

export interface ReceiptData {
  merchant: Field<string> | null;
  date: Field<string> | null;
  total: Field<bigint> | null;
  subtotal: Field<bigint> | null;
  tax: Field<bigint> | null;
  discount: Field<bigint> | null;
  items: ReceiptItem[];
  paymentMode: Field<"upi" | "card" | "cash" | "other"> | null;
  last4: Field<string> | null;
  reference: Field<string> | null;
  gstin: Field<string> | null;
  tally: Tally;
}

export interface BillData {
  biller: Field<string> | null;
  /** "electricity", "mobile", "credit card" ... */
  category: Field<string> | null;
  accountRef: Field<string> | null;
  billDate: Field<string> | null;
  dueDate: Field<string> | null;
  amountDue: Field<bigint> | null;
  minimumDue: Field<bigint> | null;
  periodFrom: Field<string> | null;
  periodTo: Field<string> | null;
  /** a bill that has already been paid says so */
  paid: boolean;
  tally: Tally;
}

export interface PolicyData {
  insurer: Field<string> | null;
  policyName: Field<string> | null;
  policyNo: Field<string> | null;
  holder: Field<string> | null;
  kind: Field<"life" | "term" | "health" | "vehicle" | "home" | "travel" | "other"> | null;
  coverMinor: Field<bigint> | null;
  premiumMinor: Field<bigint> | null;
  frequency: Field<"monthly" | "quarterly" | "semiannual" | "annual" | "single"> | null;
  startsOn: Field<string> | null;
  endsOn: Field<string> | null;
  nextDueOn: Field<string> | null;
  nominee: Field<string> | null;
  tally: Tally;
}

export interface LeaseData {
  landlord: Field<string> | null;
  tenant: Field<string> | null;
  address: Field<string> | null;
  rentMinor: Field<bigint> | null;
  depositMinor: Field<bigint> | null;
  maintenanceMinor: Field<bigint> | null;
  startsOn: Field<string> | null;
  endsOn: Field<string> | null;
  termMonths: Field<number> | null;
  lockInMonths: Field<number> | null;
  escalationPct: Field<number> | null;
  rentDueDay: Field<number> | null;
  tally: Tally;
}

export interface PayslipData {
  employer: Field<string> | null;
  employee: Field<string> | null;
  /** YYYY-MM */
  month: Field<string> | null;
  grossMinor: Field<bigint> | null;
  deductionsMinor: Field<bigint> | null;
  netMinor: Field<bigint> | null;
  earnings: { name: string; amountMinor: bigint }[];
  deductions: { name: string; amountMinor: bigint }[];
  tally: Tally;
}

export interface StatementData {
  rowCount: number;
  /** the text, for the statement importer to read */
  text: string;
  tally: Tally;
}

export type Extracted =
  | { kind: "receipt" | "invoice"; data: ReceiptData }
  | { kind: "bill"; data: BillData }
  | { kind: "policy"; data: PolicyData }
  | { kind: "lease"; data: LeaseData }
  | { kind: "payslip"; data: PayslipData }
  | { kind: "statement"; data: StatementData }
  | { kind: "identity" | "other"; data: null };

export interface Understood {
  classification: Classification;
  extracted: Extracted;
  /** things worth telling the person: low confidence, a figure that does not add up */
  warnings: string[];
  doc: OcrDocument;
}
