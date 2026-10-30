/**
 * What kinds of account Financer knows, and the extra facts each kind carries.
 *
 * The base account (name, currency, opening balance) is the same for every kind. The kind-specific
 * facts live in a small validated object, so adding a field to loans never touches property accounts.
 */
import { z } from "zod";

export const AccountKinds = [
  "bank",
  "cash",
  "credit_card",
  "loan",
  "investment",
  "crypto",
  "property",
  "vehicle",
  "other_asset",
  "other_liability",
  "other", // legacy: treated as an asset
] as const;
export type AccountKindName = (typeof AccountKinds)[number];

/** Balances the household owes. Stored negative, shown as "owed". */
export const LIABILITY_KIND_SET: ReadonlySet<string> = new Set(["credit_card", "loan", "other_liability"]);

/**
 * Kinds with no day-to-day register: their balance is the latest value somebody recorded
 * (a house valued at 1.2 crore, a car, gold) rather than a running total of transactions.
 */
export const VALUATION_KIND_SET: ReadonlySet<string> = new Set([
  "property",
  "vehicle",
  "other_asset",
  "other_liability",
  "other",
]);

export const SUBTYPES: Record<string, readonly { value: string; label: string }[]> = {
  bank: [
    { value: "savings", label: "Savings" },
    { value: "checking", label: "Current / checking" },
    { value: "money_market", label: "Money market" },
    { value: "cd", label: "Certificate of deposit" },
  ],
  loan: [
    { value: "mortgage", label: "Home loan" },
    { value: "auto", label: "Car / vehicle loan" },
    { value: "student", label: "Education loan" },
    { value: "home_equity", label: "Loan against property" },
    { value: "line_of_credit", label: "Overdraft / line of credit" },
    { value: "business", label: "Business loan" },
    { value: "personal", label: "Personal loan" },
    { value: "gold", label: "Gold loan" },
    { value: "other", label: "Other loan" },
  ],
  property: [
    { value: "apartment", label: "Apartment / flat" },
    { value: "single_family_home", label: "Independent house" },
    { value: "plot", label: "Plot / land" },
    { value: "agri_land", label: "Agricultural land" },
    { value: "commercial", label: "Commercial property" },
    { value: "investment_property", label: "Investment property" },
    { value: "second_home", label: "Second home" },
  ],
  investment: [
    { value: "brokerage", label: "Demat / brokerage" },
    { value: "mutual_fund", label: "Mutual funds" },
    { value: "fd", label: "Fixed deposit" },
    { value: "rd", label: "Recurring deposit" },
    { value: "ppf", label: "PPF" },
    { value: "nps", label: "NPS" },
    { value: "epf", label: "EPF" },
    { value: "ssy", label: "Sukanya Samriddhi" },
    { value: "nsc", label: "NSC" },
    { value: "scss", label: "Senior citizens savings" },
    { value: "sgb", label: "Sovereign gold bond" },
    { value: "gold", label: "Gold" },
    { value: "life_insurance", label: "Life insurance (savings)" },
    { value: "other", label: "Other investment" },
  ],
  crypto: [
    { value: "wallet", label: "Wallet" },
    { value: "exchange", label: "Exchange" },
  ],
};

const TaxTreatment = z.enum(["taxable", "tax_deferred", "tax_exempt"]);
const Bp = z.number().int().min(0).max(10000);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Minor = z.string().regex(/^\d{1,16}$/, "Enter a whole amount");

const LoanDetails = z.object({
  rateBp: Bp.optional(),
  rateType: z.enum(["fixed", "variable"]).default("fixed"),
  termMonths: z.number().int().min(1).max(720).optional(),
  startDate: IsoDate.optional(),
  originalPrincipalMinor: Minor.optional(),
  downPaymentMinor: Minor.optional(),
  rateChanges: z
    .array(z.object({ from: IsoDate, rateBp: Bp }))
    .max(60)
    .default([]),
  /** What a rate change does: keep the end date (the payment moves) or keep the payment (the tenure moves). */
  onRateChange: z.enum(["keep-term", "keep-payment"]).default("keep-term"),
  /** Lump sums paid on top of the instalments, and whether they shorten the loan or lower the payment. */
  prepayments: z
    .array(z.object({ on: IsoDate, amountMinor: Minor, effect: z.enum(["shorter-term", "lower-payment"]).default("shorter-term") }))
    .max(120)
    .default([]),
});

const CreditCardDetails = z.object({
  creditLimitMinor: Minor.optional(),
  aprBp: Bp.optional(),
  minimumPaymentMinor: Minor.optional(),
  annualFeeMinor: Minor.optional(),
  /** Day of month the statement closes / payment is due (1..28 keeps it valid every month). */
  statementDay: z.number().int().min(1).max(28).optional(),
  dueDay: z.number().int().min(1).max(28).optional(),
  expiryMonth: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

const PropertyDetails = z.object({
  areaValue: z.number().int().min(0).max(100_000_000).optional(),
  areaUnit: z.enum(["sqft", "sqm", "acre"]).default("sqft"),
  yearBuilt: z.number().int().min(1800).max(2100).optional(),
  purchaseDate: IsoDate.optional(),
  purchasePriceMinor: Minor.optional(),
});

const VehicleDetails = z.object({
  make: z.string().trim().max(60).optional(),
  model: z.string().trim().max(60).optional(),
  year: z.number().int().min(1900).max(2100).optional(),
  registration: z.string().trim().max(20).optional(),
  mileageValue: z.number().int().min(0).max(10_000_000).optional(),
  mileageUnit: z.enum(["km", "mi"]).default("km"),
});

const TaxDetails = z.object({ taxTreatment: TaxTreatment.default("taxable") });

const SCHEMAS: Record<string, z.ZodTypeAny> = {
  loan: LoanDetails,
  credit_card: CreditCardDetails,
  property: PropertyDetails,
  vehicle: VehicleDetails,
  investment: TaxDetails,
  crypto: TaxDetails,
};

export type LoanDetails = z.infer<typeof LoanDetails>;
export type CreditCardDetails = z.infer<typeof CreditCardDetails>;

/** Validate and normalise the kind-specific details; unknown kinds accept nothing but an empty object. */
export function parseAccountDetails(kind: string, raw: unknown): Record<string, unknown> {
  const schema = SCHEMAS[kind];
  if (!schema) {
    const parsed = z
      .object({})
      .strict()
      .safeParse(raw ?? {});
    if (!parsed.success) throw new z.ZodError(parsed.error.issues);
    return {};
  }
  return schema.parse(raw ?? {}) as Record<string, unknown>;
}

export function isSubtypeOf(kind: string, subtype: string): boolean {
  const list = SUBTYPES[kind];
  if (!list) return subtype === "";
  return subtype === "" || list.some((s) => s.value === subtype);
}
