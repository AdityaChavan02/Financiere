/** Shapes the API returns (kept next to the client so pages stay readable). Money is minor-unit strings. */
export interface Me {
  user: { id: string; name: string; email: string; role: "owner" | "admin" | "member" | "viewer" };
  household: {
    id: string;
    currency: string;
    timezone?: string;
    locale?: string;
    fiscalYearStartMonth?: number;
  };
  product?: { name: string };
}

export interface Account {
  id: string;
  name: string;
  kind:
    | "cash"
    | "bank"
    | "credit_card"
    | "loan"
    | "investment"
    | "crypto"
    | "property"
    | "vehicle"
    | "other_asset"
    | "other_liability"
    | "other";
  currency: string;
  institution: string;
  last4: string;
  openingBalanceMinor: string;
  openingDate: string;
  archived: boolean;
  balanceMinor: string;
  transactionCount: number;
  lastActivity: string | null;
  ownerPersonId: string | null;
  subtype: string;
  details: Record<string, unknown>;
  excludeFromReports: boolean;
  notes: string;
  visibility: "household" | "private";
  ownerUserId: string | null;
  canEdit: boolean;
}

export interface Category {
  id: string;
  name: string;
  kind: "income" | "expense" | "transfer";
  parentId: string | null;
  color: string;
  icon: string;
  systemKey: string | null;
  transactionCount: number;
}

export interface Transaction {
  id: string;
  accountId: string;
  postedOn: string;
  amountMinor: string;
  payee: string;
  /** the person-friendly name: "Zomato Ltd" rather than the bank's UPI string */
  payeeClean: string;
  memo: string;
  categoryId: string | null;
  isTransfer: boolean;
  transferGroup: string | null;
  categorizedBy: string;
  merchantId: string | null;
  notes: string;
  excluded: boolean;
  /** when the record last changed, to catch two people editing at once */
  updatedAt?: string;
  kind:
    | "standard"
    | "one_time"
    | "cc_payment"
    | "loan_payment"
    | "investment_contribution"
    | "reconciliation";
  isSplit: boolean;
  tagIds: string[];
  /** pending until the statement shows it */
  state?: "pending" | "posted";
  /** the part of this purchase that refunds have been matched against, and the part of this credit matched to purchases */
  refundedMinor?: string;
  refundOfMinor?: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  usedCount: number;
}

export interface Merchant {
  id: string;
  name: string;
  color: string;
  websiteUrl: string;
  usedCount: number;
}

export interface SplitPart {
  id: string;
  amountMinor: string;
  categoryId: string | null;
  memo: string;
}

export interface Attachment {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface Rule {
  id: string;
  field: "payee" | "memo" | "amount";
  op: "contains" | "equals" | "starts_with" | "regex" | "gt" | "lt";
  value: string;
  categoryId: string;
  priority: number;
  active: boolean;
}

export interface BudgetLine {
  categoryId: string;
  budgetMinor: string;
  spentMinor: string;
  remainingMinor: string;
  ratio: number;
  status: "ok" | "warning" | "over";
}

export interface Dashboard {
  currency: string;
  asOf: string;
  cashflow: {
    month: string;
    incomeMinor: string;
    expenseMinor: string;
    netMinor: string;
    /** money put into investments (inside expense) */
    investedMinor?: string;
    loanPaymentsMinor?: string;
    /** income less spending, counting investing as kept */
    keptMinor?: string;
  }[];
  spendingByCategory: { categoryId: string | null; totalMinor: string; count: number }[];
  /** spending beyond the largest categories listed, so parts add up to the month */
  spendingOtherMinor: string;
  netWorth: {
    assetsMinor: string;
    /** cash you could spend now, and the rest of the assets (investments, property) that is locked up */
    liquidMinor?: string;
    lockedMinor?: string;
    liabilitiesMinor: string;
    netMinor: string;
    otherCurrencyAccounts: number;
    /** where the figure comes from: accounts, gold/bonds/deposits, recorded properties */
    breakdown?: { key: string; label: string; valueMinor: string }[];
    /** oldest exchange rate used; null when everything is in the household currency */
    rateAsOf?: string | null;
  };
  accounts: { id: string; name: string; kind: string; currency: string; balanceMinor: string }[];
  uncategorizedCount: number;
  recent: {
    id: string;
    postedOn: string;
    amountMinor: string;
    payee: string;
    payeeClean: string;
    categoryId: string | null;
    accountId: string;
  }[];
}

export interface ImportBatch {
  id: string;
  accountId: string;
  filename: string;
  rowCount: number;
  importedCount: number;
  skippedCount: number;
  createdAt: string;
  /** "verified" when its balances were checked row by row; "unverified" when the file had no usable balance column. */
  verification: "verified" | "unverified";
  periodFrom: string | null;
  periodTo: string | null;
}

export interface Person {
  id: string;
  name: string;
  relationship: string;
  gender: string;
  dob: string | null;
  expectedOn: string | null;
  bloodGroup: string;
  fatherId: string | null;
  motherId: string | null;
  spouseId: string | null;
  userId: string | null;
  hasLogin: boolean;
  active: boolean;
  canSeeDetails: boolean;
  passportExpiry: string | null;
  licenceExpiry: string | null;
}

export interface PersonDetails {
  pan: string;
  aadhaarLast4: string;
  passportNo: string;
  licenceNo: string;
  phone: string;
  address: string;
  otherIds: Record<string, string>;
  notes: string;
}

export interface DocumentItem {
  id: string;
  personId: string | null;
  title: string;
  docType: string;
  mime: string;
  sizeBytes: number;
  expiryOn: string | null;
  createdAt: string;
}
