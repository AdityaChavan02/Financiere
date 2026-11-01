/**
 * The catalogue of actions. Each entry points at the route that implements it, so the registry adds
 * policy (who, how risky, who must confirm) without duplicating business logic. When a route's logic is
 * migrated into a service function, only `http` changes here: callers never notice.
 */
import {
  AccountInput,
  CategoryInput,
  CurrencyCode,
  IsoDateString,
  MerchantInput,
  RuleInput,
  SplitInput,
  TagInput,
  TransactionInput,
  TransactionPatch,
  TransactionQuery,
  TransactionSummaryQuery,
  Uuid,
} from "@financer/core";
import { z } from "zod";
import {
  HoldingInput,
  PendingInput,
  PolicyInput,
  PropertyInput,
  SinkingFundInput,
} from "../ledger-schemas.js";
import { ActionRegistry, ROLES } from "./registry.js";

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");
const Empty = z.object({}).strict();

export function buildRegistry(): ActionRegistry {
  const r = new ActionRegistry();
  const { ALL, WRITERS } = ROLES;

  // ---- help: the person's own message to us. Held on this computer; nothing is sent.
  r.register({
    name: "feedback.submit",
    version: 1,
    description:
      "Save a suggestion, question or problem report from the person (kind: question, suggestion, improvement or error). It is kept on this computer; nothing is sent.",
    input: z.object({
      kind: z.enum(["question", "suggestion", "improvement", "error"]),
      message: z.string().max(2000),
      screen: z.string().max(200).optional(),
      via: z.enum(["form", "warren"]).optional(),
    }),
    riskClass: "medium",
    roles: ALL,
    skillTags: ["help", "feedback", "suggestion"],
    http: { method: "POST", path: "/api/feedback" },
  });

  // ---- accounts
  r.register({
    name: "account.list",
    version: 1,
    description: "List the household's accounts with their current balances.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["accounts", "balance", "overview"],
    http: { method: "GET", path: "/api/accounts" },
  });
  r.register({
    name: "account.create",
    version: 1,
    description: "Create a new account (bank, cash, card, loan, investment, property).",
    input: AccountInput,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["accounts"],
    http: { method: "POST", path: "/api/accounts" },
  });

  r.register({
    name: "account.set_value",
    version: 1,
    description:
      "Record what an account is worth or what its statement balance is on a date. For accounts with a register this posts one adjusting entry; liabilities are negative.",
    input: z.object({
      id: Uuid,
      valuedOn: IsoDateString,
      amountMinor: z.string(),
      note: z.string().optional(),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["accounts", "valuation", "balance"],
    http: { method: "POST", path: "/api/accounts/{id}/valuations" },
  });
  r.register({
    name: "loan.schedule",
    version: 1,
    description: "Repayment schedule, monthly payment, total interest and payoff date for a loan account.",
    input: z.object({ id: Uuid }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["loans", "accounts"],
    http: { method: "GET", path: "/api/accounts/{id}/loan" },
  });
  r.register({
    name: "fx.list",
    version: 1,
    description: "Latest exchange rates and which currencies in use still lack a rate.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["currency", "networth"],
    http: { method: "GET", path: "/api/exchange-rates" },
  });
  r.register({
    name: "fx.set_rate",
    version: 1,
    description: "Set an exchange rate by hand: units of `to` per one unit of `from`, as text like 83.25.",
    input: z.object({ from: CurrencyCode, to: CurrencyCode, date: IsoDateString, rate: z.string() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["currency"],
    http: { method: "PUT", path: "/api/exchange-rates" },
  });

  // ---- transactions
  r.register({
    name: "transaction.search",
    version: 1,
    description: "Find transactions by account, category, date range or free text in payee/memo.",
    input: TransactionQuery,
    riskClass: "low",
    roles: ALL,
    skillTags: ["transactions", "spending", "search"],
    http: { method: "GET", path: "/api/transactions" },
  });
  r.register({
    name: "transaction.summary",
    version: 1,
    description:
      "Add up the household's payments that match (by dates, account, category or words): how many, how much each way, the biggest, smallest and latest, and a ranking by category or payee. Use this for any question about how much, how many or which.",
    input: TransactionSummaryQuery,
    riskClass: "low",
    roles: ALL,
    skillTags: ["transactions", "spending", "search"],
    http: { method: "GET", path: "/api/transactions/summary" },
  });
  r.register({
    name: "transaction.create",
    version: 1,
    description:
      "Record one transaction. Amounts are integer minor units (paise/cents); money out is negative.",
    input: TransactionInput,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["transactions", "entry"],
    http: { method: "POST", path: "/api/transactions" },
  });
  r.register({
    name: "transaction.update",
    version: 1,
    description: "Change a transaction's date, amount, payee, memo or category.",
    input: TransactionPatch.extend({ id: Uuid }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["transactions", "categorize"],
    http: { method: "PATCH", path: "/api/transactions/{id}" },
  });
  r.register({
    name: "transaction.delete",
    version: 1,
    description: "Delete a transaction (both legs if it is a transfer). Cannot be undone.",
    input: z.object({ id: Uuid }),
    riskClass: "high",
    roles: WRITERS,
    skillTags: ["transactions"],
    http: { method: "DELETE", path: "/api/transactions/{id}" },
  });
  r.register({
    name: "transaction.apply_rules",
    version: 1,
    description: "Run the categorisation rules over uncategorised transactions.",
    input: Empty,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["categorize", "rules"],
    http: { method: "POST", path: "/api/transactions/apply-rules" },
  });

  r.register({
    name: "transaction.split",
    version: 1,
    description:
      "Divide one transaction across several categories. The parts must add up to the amount exactly.",
    input: SplitInput.extend({ id: Uuid }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["transactions", "categorize"],
    http: { method: "PUT", path: "/api/transactions/{id}/splits" },
  });

  // ---- tags & merchants
  r.register({
    name: "tag.list",
    version: 1,
    description: "List tags with how many transactions use each.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["tags", "categorize", "transactions"],
    http: { method: "GET", path: "/api/tags" },
  });
  r.register({
    name: "tag.create",
    version: 1,
    description: "Create a tag.",
    input: TagInput,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["tags"],
    http: { method: "POST", path: "/api/tags" },
  });
  r.register({
    name: "merchant.list",
    version: 1,
    description: "List merchants with how many transactions each has.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["merchants", "spending"],
    http: { method: "GET", path: "/api/merchants" },
  });
  r.register({
    name: "merchant.create",
    version: 1,
    description: "Create a merchant.",
    input: MerchantInput,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["merchants"],
    http: { method: "POST", path: "/api/merchants" },
  });
  r.register({
    name: "merchant.from_payees",
    version: 1,
    description: "Create merchants from payees that repeat and link their transactions.",
    input: Empty,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["merchants", "categorize"],
    http: { method: "POST", path: "/api/merchants/from-payees" },
  });

  // ---- categories & rules
  r.register({
    name: "category.list",
    version: 1,
    description: "List categories.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["categories", "categorize", "transactions"],
    http: { method: "GET", path: "/api/categories" },
  });
  r.register({
    name: "category.create",
    version: 1,
    description: "Create a category.",
    input: CategoryInput,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["categories"],
    http: { method: "POST", path: "/api/categories" },
  });
  r.register({
    name: "rule.list",
    version: 1,
    description: "List categorisation rules.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["rules", "categorize"],
    http: { method: "GET", path: "/api/rules" },
  });
  r.register({
    name: "rule.create",
    version: 1,
    description: "Create a rule that categorises matching transactions automatically.",
    input: RuleInput,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["rules", "categorize"],
    http: { method: "POST", path: "/api/rules" },
  });

  // ---- budgets & reports
  r.register({
    name: "budget.status",
    version: 1,
    description: "Budgets for a month with the amount spent against each.",
    input: z.object({ month: Month }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["budgets", "spending"],
    http: { method: "GET", path: "/api/budgets" },
  });
  r.register({
    name: "report.dashboard",
    version: 1,
    description: "Net worth, income and spending summary and trends.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["reports", "overview", "spending", "networth"],
    http: { method: "GET", path: "/api/reports/dashboard" },
  });

  // ---- goals
  r.register({
    name: "goal.list",
    version: 1,
    description:
      "Savings goals with how much is set aside, what is left, the pace and whether each is on track.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["goals", "savings", "overview"],
    http: { method: "GET", path: "/api/goals" },
  });
  r.register({
    name: "goal.create",
    version: 1,
    description:
      "Create a savings goal backed by accounts. accounts is a list of {accountId, allocatedMinor}; allocatedMinor null means the whole account.",
    input: z.object({
      name: z.string(),
      targetMinor: z.string(),
      targetDate: IsoDateString.nullable().optional(),
      accounts: z
        .array(z.object({ accountId: Uuid, allocatedMinor: z.string().nullable().optional() }))
        .min(1),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["goals", "savings"],
    http: { method: "POST", path: "/api/goals" },
  });
  r.register({
    name: "goal.pledge",
    version: 1,
    description:
      "Pledge an amount towards a goal from a linked account; it settles when the matching deposit arrives.",
    input: z.object({ id: Uuid, accountId: Uuid, amountMinor: z.string() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["goals", "savings"],
    http: { method: "POST", path: "/api/goals/{id}/pledges" },
  });

  // ---- bills and recurring payments
  r.register({
    name: "bills.upcoming",
    version: 1,
    description:
      "Bills, subscriptions and income due in a date range with their state: upcoming, due, overdue, paid.",
    input: z.object({ from: IsoDateString.optional(), to: IsoDateString.optional() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["bills", "recurring", "overview"],
    http: { method: "GET", path: "/api/recurring/bills" },
  });
  r.register({
    name: "bills.summary",
    version: 1,
    description: "How many bills are overdue or due this week, and what recurring payments cost per month.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["bills", "recurring", "overview", "subscriptions"],
    http: { method: "GET", path: "/api/recurring/summary" },
  });
  r.register({
    name: "recurring.list",
    version: 1,
    description:
      "Recurring series: bills, subscriptions, income and instalments, with next due date and monthly cost.",
    input: z.object({ status: z.enum(["suggested", "active", "paused", "cancelled", "ended"]).optional() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["recurring", "bills", "subscriptions"],
    http: { method: "GET", path: "/api/recurring" },
  });
  r.register({
    name: "recurring.create",
    version: 1,
    description:
      "Track a repeating payment. frequency is weekly, biweekly, semimonthly, monthly, quarterly, semiannual or annual; monthly needs dayOfMonth.",
    input: z.object({
      name: z.string(),
      kind: z.enum(["bill", "subscription", "income", "installment"]).optional(),
      amountMinor: z.string(),
      frequency: z.enum([
        "weekly",
        "biweekly",
        "semimonthly",
        "monthly",
        "quarterly",
        "semiannual",
        "annual",
      ]),
      dayOfMonth: z.number().int().optional(),
      weekday: z.number().int().optional(),
      accountId: Uuid.nullable().optional(),
      payee: z.string().optional(),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["recurring", "bills", "subscriptions"],
    http: { method: "POST", path: "/api/recurring" },
  });
  r.register({
    name: "bill.mark_paid",
    version: 1,
    description: "Mark one due date as paid, optionally linking the transaction that paid it.",
    input: z.object({ id: Uuid, transactionId: Uuid.optional() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["bills", "recurring"],
    http: { method: "POST", path: "/api/recurring/occurrences/{id}/pay" },
  });
  r.register({
    name: "bill.skip",
    version: 1,
    description: "Skip one due date (it will not be paid this time).",
    input: z.object({ id: Uuid }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["bills", "recurring"],
    http: { method: "POST", path: "/api/recurring/occurrences/{id}/skip" },
  });
  r.register({
    name: "recurring.detect",
    version: 1,
    description: "Look through past transactions for repeating payments and propose them as suggestions.",
    input: Empty,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["recurring", "subscriptions"],
    http: { method: "POST", path: "/api/recurring/detect" },
  });

  // ---- budgets, transfers, rules
  r.register({
    name: "budget.set",
    version: 1,
    description: "Set what a category may spend in a month (amountMinor 0 removes it).",
    input: z.object({ month: Month, categoryId: Uuid, amountMinor: z.string() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["budgets"],
    http: { method: "PUT", path: "/api/budgets" },
  });
  r.register({
    name: "budget.move",
    version: 1,
    description: "Move budget from one category to another within a month.",
    input: z.object({ month: Month, fromCategoryId: Uuid, toCategoryId: Uuid, amountMinor: z.string() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["budgets"],
    http: { method: "POST", path: "/api/budgets/move" },
  });
  r.register({
    name: "budget.copy",
    version: 1,
    description: "Start a month's budget from another month.",
    input: z.object({ from: Month, to: Month }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["budgets"],
    http: { method: "POST", path: "/api/budgets/copy" },
  });
  r.register({
    name: "transfer.list",
    version: 1,
    description:
      "Transfers between the household's own accounts, including pending matches awaiting confirmation.",
    input: z.object({ status: z.enum(["pending", "confirmed"]).optional() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["transfers", "accounts"],
    http: { method: "GET", path: "/api/transfers" },
  });
  r.register({
    name: "transfer.auto_match",
    version: 1,
    description:
      "Find debits and credits in different accounts that are one transfer and pair them (pending confirmation).",
    input: Empty,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["transfers"],
    http: { method: "POST", path: "/api/transfers/auto-match" },
  });
  r.register({
    name: "transfer.confirm",
    version: 1,
    description: "Confirm a pending transfer match.",
    input: z.object({ id: Uuid }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["transfers"],
    http: { method: "POST", path: "/api/transfers/{id}/confirm" },
  });
  r.register({
    name: "rule.run_all",
    version: 1,
    description: "Run every active rule, in order, over all transactions. Hand-set values are kept.",
    input: Empty,
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["rules", "categorize"],
    http: { method: "POST", path: "/api/rules/run" },
  });
  r.register({
    name: "rule.from_payee",
    version: 1,
    description:
      "Always put a payee in a category: creates a rule, optionally applying it to existing transactions.",
    input: z.object({ payee: z.string(), categoryId: Uuid, applyToExisting: z.boolean().optional() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["rules", "categorize"],
    http: { method: "POST", path: "/api/rules/from-payee" },
  });
  r.register({
    name: "rule.history",
    version: 1,
    description: "Recent rule runs: which rules ran, how many transactions matched and changed.",
    input: z.object({ ruleId: Uuid.optional() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["rules"],
    http: { method: "GET", path: "/api/rules/runs" },
  });

  // ---- investments
  r.register({
    name: "investments.summary",
    version: 1,
    description:
      "Portfolio: holdings with quantity, average cost, value and gain, allocation by asset class, realised gains this financial year, income and annual return.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["investments", "portfolio", "networth", "overview"],
    http: { method: "GET", path: "/api/investments" },
  });
  r.register({
    name: "investments.realized",
    version: 1,
    description: "Sales with proceeds, cost (first-in-first-out), gain and holding period, for a date range.",
    input: z.object({ from: IsoDateString.optional(), to: IsoDateString.optional() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["investments", "tax", "gains"],
    http: { method: "GET", path: "/api/investments/realized" },
  });
  r.register({
    name: "security.list",
    version: 1,
    description: "Securities the household tracks with their latest recorded price.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["investments"],
    http: { method: "GET", path: "/api/securities" },
  });
  r.register({
    name: "security.set_price",
    version: 1,
    description:
      "Record a security's price on a date. prices is a list of {date, price}; price is a decimal string.",
    input: z.object({
      id: Uuid,
      prices: z.array(z.object({ date: IsoDateString, price: z.string() })).min(1),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["investments"],
    http: { method: "POST", path: "/api/securities/{id}/prices" },
  });
  r.register({
    name: "trade.record",
    version: 1,
    description:
      "Record a buy or sell on an investment account. qty and price are decimal strings; feeMinor is the fee in minor units.",
    input: z.object({
      id: Uuid,
      securityId: Uuid,
      date: IsoDateString,
      side: z.enum(["buy", "sell"]),
      qty: z.string(),
      price: z.string(),
      feeMinor: z.string().optional(),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["investments", "entry"],
    http: { method: "POST", path: "/api/accounts/{id}/trades" },
  });

  // ---- business books
  r.register({
    name: "business.list",
    version: 1,
    description: "List the businesses whose books are kept here.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["business", "overview"],
    http: { method: "GET", path: "/api/businesses" },
  });
  r.register({
    name: "business.overview",
    version: 1,
    description: "Cash, receivables, payables, profit this month and overdue invoices.",
    input: z.object({ id: Uuid }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["business", "overview", "invoices"],
    http: { method: "GET", path: "/api/businesses/{id}/overview" },
  });
  r.register({
    name: "invoice.list",
    version: 1,
    description: "List sales invoices or purchase bills for a business.",
    input: z.object({ id: Uuid, kind: z.enum(["sale", "purchase"]).optional() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["business", "invoices"],
    http: { method: "GET", path: "/api/businesses/{id}/invoices" },
  });
  r.register({
    name: "business.profit_loss",
    version: 1,
    description: "Profit and loss for a business over a date range.",
    input: z.object({ id: Uuid, from: IsoDateString, to: IsoDateString }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["business", "reports"],
    http: { method: "GET", path: "/api/businesses/{id}/reports/profit-loss" },
  });
  r.register({
    name: "business.receivables",
    version: 1,
    description: "Which customers owe money and how late it is.",
    input: z.object({ id: Uuid }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["business", "invoices", "reports"],
    http: { method: "GET", path: "/api/businesses/{id}/reports/receivables" },
  });

  // ---- family ledger: properties, holdings, policies, sinking funds, pending
  const reads: [string, string, string, string[]][] = [
    [
      "property.list",
      "Properties with who pays what and how many documents each has.",
      "/api/ledger/properties",
      ["property", "family"],
    ],
    [
      "holding.list",
      "Gold, silver, bonds, deposits and other holdings with today's value and gain.",
      "/api/ledger/holdings",
      ["holdings", "gold", "wealth"],
    ],
    [
      "policy.list",
      "Insurance policies: cover, premium, next due date and status.",
      "/api/ledger/policies",
      ["insurance", "policy"],
    ],
    [
      "sinking_fund.list",
      "Sinking funds: money set aside for a known future expense, with progress.",
      "/api/ledger/sinking-funds",
      ["savings", "sinking"],
    ],
    [
      "pending.list",
      "Money owed to the household and money it owes, with what is still outstanding.",
      "/api/ledger/pending",
      ["pending", "owed", "receivable", "payable"],
    ],
    [
      "notification.list",
      "What needs attention now: bills, premiums, expiring documents, reminders.",
      "/api/notifications",
      ["alerts", "reminders"],
    ],
    [
      "home.overview",
      "This month at a glance: received, spent, left to spend, coming up, insights.",
      "/api/home",
      ["overview", "summary"],
    ],
  ];
  for (const [name, description, path, skillTags] of reads) {
    r.register({
      name,
      version: 1,
      description,
      input: Empty,
      riskClass: "low",
      roles: ALL,
      skillTags,
      http: { method: "GET", path },
    });
  }
  const loose = z.object({}).passthrough();
  const writes: [string, string, string, string[], z.ZodTypeAny][] = [
    [
      "property.create",
      "Add a property (home, land, vehicle) to the register.",
      "/api/ledger/properties",
      ["property"],
      PropertyInput,
    ],
    [
      "holding.create",
      "Add a holding such as gold, silver, a bond or a deposit.",
      "/api/ledger/holdings",
      ["holdings"],
      HoldingInput,
    ],
    ["policy.create", "Add an insurance policy.", "/api/ledger/policies", ["insurance"], PolicyInput],
    [
      "sinking_fund.create",
      "Start a sinking fund for a known future expense.",
      "/api/ledger/sinking-funds",
      ["savings"],
      SinkingFundInput,
    ],
    [
      "pending.create",
      "Record money someone owes the household, or that it owes.",
      "/api/ledger/pending",
      ["pending"],
      PendingInput,
    ],
    [
      "reminder.create",
      "Set a reminder for a date, once or repeating.",
      "/api/reminders",
      ["reminders"],
      loose,
    ],
  ];
  for (const [name, description, path, skillTags, input] of writes) {
    r.register({
      name,
      version: 1,
      description,
      input,
      riskClass: "medium",
      roles: WRITERS,
      skillTags,
      http: { method: "POST", path },
    });
  }
  r.register({
    name: "holding.set_rate",
    version: 1,
    description:
      "Set today's rate for a holding key (for example gold-24k) so every holding using it is revalued.",
    input: z.object({ rateKey: z.string(), rateMinor: z.string(), onDate: IsoDateString.optional() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["holdings", "gold"],
    http: { method: "PUT", path: "/api/ledger/holding-rates" },
  });
  r.register({
    name: "pending.settle",
    version: 1,
    description: "Record a part or full payment against a pending receivable or payable.",
    input: z.object({
      id: Uuid,
      amountMinor: z.string(),
      onDate: IsoDateString.optional(),
      note: z.string().optional(),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["pending"],
    http: { method: "POST", path: "/api/ledger/pending/{id}/settle" },
  });
  r.register({
    name: "sinking_fund.contribute",
    version: 1,
    description: "Add money to a sinking fund, or take some back out (negative).",
    input: z.object({
      id: Uuid,
      amountMinor: z.string(),
      onDate: IsoDateString.optional(),
      note: z.string().optional(),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["savings", "sinking"],
    http: { method: "POST", path: "/api/ledger/sinking-funds/{id}/contributions" },
  });

  // ---- boards
  r.register({
    name: "board.list",
    version: 1,
    description: "List the household's whiteboards (ideas, flowcharts, notes).",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["board", "ideas", "planning"],
    http: { method: "GET", path: "/api/boards" },
  });
  r.register({
    name: "board.create",
    version: 1,
    description: "Create an empty whiteboard.",
    input: z.object({ title: z.string().optional() }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["board", "ideas"],
    http: { method: "POST", path: "/api/boards" },
  });

  r.register({
    name: "pot.list",
    version: 1,
    description:
      "Every pot (a goal's smaller targets with their own dates), with progress, how much each needs per month and which need more effort.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["goals", "pots", "planning"],
    http: { method: "GET", path: "/api/pots" },
  });
  r.register({
    name: "pot.create",
    version: 1,
    description: "Add a pot (a smaller target with a date) inside a goal.",
    input: z.object({
      id: Uuid,
      name: z.string(),
      targetMinor: z.string(),
      targetDate: IsoDateString.nullable().optional(),
    }),
    riskClass: "medium",
    roles: WRITERS,
    skillTags: ["goals", "pots"],
    http: { method: "POST", path: "/api/goals/{id}/pots" },
  });

  r.register({
    name: "plan.get",
    version: 1,
    description:
      "The financial plan over a span of months: projection, independence number, protection checks, model allocation and next steps. Illustrative, not advice.",
    input: z.object({ months: z.number().int().min(1).max(900).optional() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["plan", "planning", "independence", "retirement", "wealth"],
    http: { method: "GET", path: "/api/plan" },
  });

  r.register({
    name: "insight.list",
    version: 1,
    description: "Things worth noticing this month, each with the evidence it rests on.",
    input: Empty,
    riskClass: "low",
    roles: ALL,
    skillTags: ["insights", "overview", "spending"],
    http: { method: "GET", path: "/api/insights" },
  });
  r.register({
    name: "search.semantic",
    version: 1,
    description: "Find transactions by meaning (for example 'things for the kids'), not only by exact words.",
    input: z.object({ q: z.string() }),
    riskClass: "low",
    roles: ALL,
    skillTags: ["search", "transactions"],
    http: { method: "GET", path: "/api/search/semantic" },
  });

  return r;
}
