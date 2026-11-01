/**
 * Shared request/response shapes (zod). The API validates with these; the web client infers its
 * types from them, so a field can never mean one thing on the server and another in the UI.
 *
 * Money on the wire is `{ minor: "12345", currency: "INR" }`-style: an integer STRING in minor
 * units. JSON numbers are doubles; money never rides in one.
 */

import { z } from "zod";
import { DETAIL_FIELDS } from "./import/details.js";
import { AccountKinds } from "./accountTypes.js";
import { isIsoDate } from "./dates.js";
import { DEFAULT_CURRENCY, MAX_MINOR } from "./money.js";

/** BigInt(text) that returns null instead of throwing (zod runs refinements even after a regex failed). */
export function safeBigInt(text: string): bigint | null {
  return /^-?\d{1,20}$/.test(text) ? BigInt(text) : null;
}

export const MinorString = z
  .string()
  .regex(/^-?\d{1,16}$/, "Amount must be a whole number of minor units")
  .refine((s) => {
    const v = safeBigInt(s);
    return v !== null && v <= MAX_MINOR && v >= -MAX_MINOR;
  }, "Amount is too large");

export const CurrencyCode = z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, e.g. INR");
export const IsoDateString = z.string().refine(isIsoDate, "Use a valid date, YYYY-MM-DD");
export const Uuid = z.string().uuid();

export const AccountKind = z.enum(AccountKinds);
export type AccountKind = z.infer<typeof AccountKind>;
/** Account kinds whose balance is something the household owes. */
export const LIABILITY_KINDS: readonly AccountKind[] = ["credit_card", "loan", "other_liability"];

export const CategoryKind = z.enum(["income", "expense", "transfer"]);
export type CategoryKind = z.infer<typeof CategoryKind>;

export const Role = z.enum(["owner", "admin", "member", "viewer"]);
export type Role = z.infer<typeof Role>;

// ---------------------------------------------------------------- auth
export const RegisterInput = z.object({
  householdName: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12, "Use at least 12 characters").max(200),
  currency: CurrencyCode.default(DEFAULT_CURRENCY),
  /** The person accepts the terms and privacy notice. Required when anyone may sign up. */
  acceptNotice: z.boolean().default(false),
});
export type RegisterInput = z.infer<typeof RegisterInput>;

export const LoginInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof LoginInput>;

// ---------------------------------------------------------------- accounts
export const AccountInput = z.object({
  name: z.string().trim().min(1).max(80),
  kind: AccountKind,
  currency: CurrencyCode,
  institution: z.string().trim().max(80).default(""),
  last4: z
    .string()
    .regex(/^\d{0,4}$/)
    .default(""),
  openingBalanceMinor: MinorString.default("0"),
  openingDate: IsoDateString,
  /** The family member this account belongs to (optional). */
  ownerPersonId: Uuid.nullable().default(null),
  /** Loan type, deposit type, property type... (see SUBTYPES in accountTypes). */
  subtype: z.string().trim().max(40).default(""),
  /** Kind-specific facts, validated against the kind in the API (parseAccountDetails). */
  details: z.record(z.unknown()).default({}),
  /** Keep the account out of net worth and reports (a friend's account you only track). */
  excludeFromReports: z.boolean().default(false),
  notes: z.string().trim().max(1000).default(""),
  /** "household": everyone sees it. "private": only its owner and the people it is shared with. */
  visibility: z.enum(["household", "private"]).default("household"),
});
export type AccountInput = z.infer<typeof AccountInput>;

export const AccountPatch = AccountInput.partial().extend({ archived: z.boolean().optional() });
export type AccountPatch = z.infer<typeof AccountPatch>;

// ---------------------------------------------------------------- categories
export const CategoryInput = z.object({
  name: z.string().trim().min(1).max(60),
  kind: CategoryKind,
  parentId: Uuid.nullable().default(null),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#64748b"),
  icon: z.string().max(40).default("tag"),
});
export type CategoryInput = z.infer<typeof CategoryInput>;

// ---------------------------------------------------------------- transactions
export const TransactionKind = z.enum([
  "standard",
  "one_time",
  "cc_payment",
  "loan_payment",
  "investment_contribution",
]);
export type TransactionKind = z.infer<typeof TransactionKind>;
export const HexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Use a colour like #4da568");

export const TransactionInput = z.object({
  accountId: Uuid,
  postedOn: IsoDateString,
  amountMinor: MinorString,
  payee: z.string().trim().max(200).default(""),
  memo: z.string().trim().max(500).default(""),
  categoryId: Uuid.nullable().default(null),
  merchantId: Uuid.nullable().default(null),
  notes: z.string().trim().max(2000).default(""),
  kind: TransactionKind.default("standard"),
  tagIds: z.array(Uuid).max(20).default([]),
  /** "pending" until the statement shows it (a card hold, a UPI payment not yet settled) */
  state: z.enum(["pending", "posted"]).default("posted"),
});
export type TransactionInput = z.infer<typeof TransactionInput>;

export const TransactionPatch = z.object({
  postedOn: IsoDateString.optional(),
  amountMinor: MinorString.optional(),
  payee: z.string().trim().max(200).optional(),
  memo: z.string().trim().max(500).optional(),
  categoryId: Uuid.nullable().optional(),
  merchantId: Uuid.nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
  excluded: z.boolean().optional(),
  kind: TransactionKind.optional(),
  tagIds: z.array(Uuid).max(20).optional(),
  state: z.enum(["pending", "posted"]).optional(),
  /**
   * The `updatedAt` the person was looking at. When it is sent and the record has changed since, the edit is
   * refused with a conflict instead of silently overwriting someone else's correction.
   */
  expectedUpdatedAt: z.string().max(40).optional(),
});
export type TransactionPatch = z.infer<typeof TransactionPatch>;

export const TransactionQuery = z.object({
  accountId: Uuid.optional(),
  categoryId: z.union([Uuid, z.literal("none")]).optional(),
  from: IsoDateString.optional(),
  to: IsoDateString.optional(),
  q: z.string().trim().max(100).optional(),
  tagId: z.union([Uuid, z.literal("none")]).optional(),
  merchantId: z.union([Uuid, z.literal("none")]).optional(),
  kind: TransactionKind.optional(),
  excluded: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  cursor: z.string().max(200).optional(),
});
export type TransactionQuery = z.infer<typeof TransactionQuery>;

/** What a question about the records needs worked out over ALL matching payments (the answer-sized summary, not a list). */
export const TransactionSummaryQuery = z.object({
  accountId: Uuid.optional(),
  /** one category id, or up to five separated by commas */
  categoryId: z
    .string()
    .regex(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,4}$/i)
    .optional(),
  from: IsoDateString.optional(),
  to: IsoDateString.optional(),
  q: z.string().trim().max(100).optional(),
  /** words that count as much as the category does: a payment in the category OR with these words in its payee or note */
  alsoQ: z.string().trim().max(100).optional(),
  /** "1": only the payments that have no category yet */
  uncategorised: z.enum(["0", "1"]).optional(),
  direction: z.enum(["out", "in", "any"]).default("any"),
  group: z.enum(["none", "category", "payee"]).default("none"),
  top: z.coerce.number().int().min(1).max(50).default(5),
});
export type TransactionSummaryQuery = z.infer<typeof TransactionSummaryQuery>;

// ---------------------------------------------------------------- rules
export const RuleInput = z.object({
  field: z.enum(["payee", "memo", "amount"]),
  op: z.enum(["has_word", "contains", "equals", "starts_with", "gt", "lt"]),
  value: z.string().trim().min(1).max(200),
  categoryId: Uuid,
  priority: z.number().int().min(0).max(10000).default(100),
  active: z.boolean().default(true),
});
export type RuleInput = z.infer<typeof RuleInput>;

// ---------------------------------------------------------------- budgets
export const BudgetInput = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  categoryId: Uuid,
  amountMinor: MinorString.refine((s) => (safeBigInt(s) ?? -1n) >= 0n, "Budget cannot be negative"),
});
export type BudgetInput = z.infer<typeof BudgetInput>;

// ---------------------------------------------------------------- import
export const ImportCommit = z.object({
  accountId: Uuid,
  rows: z
    .array(
      z.object({
        /** The row's line in the file, for messages; the position in this list when omitted. */
        line: z.number().int().positive().max(1_000_000).optional(),
        date: IsoDateString,
        description: z.string().max(500),
        reference: z.string().max(200).default(""),
        amountMinor: MinorString,
        /** The running balance printed on this row, when the file has one. Null when it does not. */
        balanceMinor: MinorString.nullable().default(null),
      }),
    )
    .min(1)
    .max(20000),
  /** How many repairs the person applied to make the rows add up before importing (kept on the batch). */
  repairsApplied: z.number().int().min(0).max(100).default(0),
  /** Opening and closing balances the file states in words, when it does. The server checks them against the rows. */
  statement: z
    .object({
      openingMinor: MinorString.optional(),
      closingMinor: MinorString.optional(),
    })
    .optional(),
  filename: z.string().max(200).default(""),
  /** Categories chosen in the review step, for every row whose description is that payee. They win over automatic choices. */
  categoryChoices: z.array(z.object({ payee: z.string().max(500), categoryId: Uuid })).max(500).default([]),
  /** The column match used, kept for the next statement with the same headings once this one is verified. */
  layout: z
    .object({
      signature: z.string().min(1).max(600),
      mapping: z.object({
        date: z.number().int().min(0).max(200),
        description: z.number().int().min(0).max(200),
        reference: z.number().int().min(0).max(200).optional(),
        amount: z.number().int().min(0).max(200).optional(),
        debit: z.number().int().min(0).max(200).optional(),
        credit: z.number().int().min(0).max(200).optional(),
        balance: z.number().int().min(0).max(200).optional(),
        flag: z.number().int().min(0).max(200).optional(),
        flagDebit: z.array(z.string().max(30)).max(20).optional(),
        flagCredit: z.array(z.string().max(30)).max(20).optional(),
        dateOrder: z.enum(["dmy", "mdy"]).optional(),
        invertSign: z.boolean().optional(),
      }),
    })
    .optional(),
  /** Details the bank printed on the statement (customer ID, holder, branch...). Only the known fields are kept. */
  details: z.record(z.enum(DETAIL_FIELDS), z.string().max(400)).optional(),
});
export type ImportCommit = z.infer<typeof ImportCommit>;

/** The rows of a statement about to be imported, for the category step of the review (nothing is written). */
export const CategoryPreview = z.object({
  accountId: Uuid,
  rows: z
    .array(
      z.object({
        date: IsoDateString,
        description: z.string().max(500),
        reference: z.string().max(200).default(""),
        amountMinor: MinorString,
      }),
    )
    .min(1)
    .max(20000),
});
export type CategoryPreview = z.infer<typeof CategoryPreview>;

// ---------------------------------------------------------------- organise: tags, merchants, splits
export const TagInput = z.object({
  name: z.string().trim().min(1).max(40),
  color: HexColor.default("#e99537"),
});
export type TagInput = z.infer<typeof TagInput>;

export const MerchantInput = z.object({
  name: z.string().trim().min(1).max(100),
  color: HexColor.default("#6471eb"),
  websiteUrl: z.string().trim().max(200).default(""),
});
export type MerchantInput = z.infer<typeof MerchantInput>;

export const SplitInput = z.object({
  parts: z
    .array(
      z.object({
        amountMinor: MinorString,
        categoryId: Uuid.nullable().default(null),
        memo: z.string().trim().max(200).default(""),
      }),
    )
    .min(2)
    .max(20),
});
export type SplitInput = z.infer<typeof SplitInput>;
