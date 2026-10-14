/** Shapes the API returns (kept next to the client so pages stay readable). Money is minor-unit strings. */
export interface Me {
  user: { id: string; name: string; email: string; role: "owner" | "admin" | "member" | "viewer" };
  household: { id: string; currency: string };
}

export interface Account {
  id: string;
  name: string;
  kind: "cash" | "bank" | "credit_card" | "loan" | "investment" | "property" | "other";
  currency: string;
  institution: string;
  last4: string;
  openingBalanceMinor: string;
  openingDate: string;
  archived: boolean;
  balanceMinor: string;
  transactionCount: number;
  lastActivity: string | null;
}

export interface Category {
  id: string;
  name: string;
  kind: "income" | "expense" | "transfer";
  parentId: string | null;
  color: string;
  icon: string;
  transactionCount: number;
}

export interface Transaction {
  id: string;
  accountId: string;
  postedOn: string;
  amountMinor: string;
  payee: string;
  memo: string;
  categoryId: string | null;
  isTransfer: boolean;
  transferGroup: string | null;
  categorizedBy: string;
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
  cashflow: { month: string; incomeMinor: string; expenseMinor: string; netMinor: string }[];
  spendingByCategory: { categoryId: string | null; totalMinor: string; count: number }[];
  netWorth: { assetsMinor: string; liabilitiesMinor: string; netMinor: string; otherCurrencyAccounts: number };
  accounts: { id: string; name: string; kind: string; currency: string; balanceMinor: string }[];
  uncategorizedCount: number;
  recent: { id: string; postedOn: string; amountMinor: string; payee: string; categoryId: string | null; accountId: string }[];
}

export interface ImportBatch {
  id: string;
  accountId: string;
  filename: string;
  rowCount: number;
  importedCount: number;
  skippedCount: number;
  createdAt: string;
}
