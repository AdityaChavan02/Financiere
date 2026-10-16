import { CurrencyCode, IsoDateString, MinorString, Uuid } from "@financer/core";
import { z } from "zod";

/** Input schemas for the family ledger, shared by the routes and the Action Registry. */
export const NonNegative = MinorString.refine((s) => BigInt(s) >= 0n, "Amount cannot be negative");
export const Positive = MinorString.refine((s) => BigInt(s) > 0n, "Amount must be more than zero");
export const Note = (n: number) => z.string().trim().max(n);

export const PropertyInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(["home", "land", "vehicle", "commercial", "other"]).default("home"),
  address: Note(300).default(""),
  personId: Uuid.nullable().default(null),
  /** the account that already carries this property's value, so it is not counted twice */
  accountId: Uuid.nullable().default(null),
  /** the loan account that finances it, so equity (value less what is owed) can be shown */
  loanAccountId: Uuid.nullable().default(null),
  purchasedOn: IsoDateString.nullable().default(null),
  purchaseMinor: NonNegative.nullable().default(null),
  valueMinor: NonNegative.nullable().default(null),
  valueOn: IsoDateString.nullable().default(null),
  currency: CurrencyCode.optional(),
  notes: Note(1000).default(""),
});

export const HoldingInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(["gold", "silver", "jewellery", "bond", "sgb", "fd", "rd", "other"]).default("gold"),
  /** whole or decimal quantity as people write it (3.25 grams); stored in thousandths */
  quantity: z.number().min(0.001, "Quantity must be at least 0.001").max(1e9).default(1),
  unit: z.enum(["g", "kg", "oz", "unit", "piece"]).default("unit"),
  rateKey: Note(40).default(""),
  unitRateMinor: NonNegative.nullable().default(null),
  purchaseMinor: NonNegative.nullable().default(null),
  purchasedOn: IsoDateString.nullable().default(null),
  maturesOn: IsoDateString.nullable().default(null),
  status: z.enum(["held", "sold", "pledged", "gifted"]).default("held"),
  statusNote: Note(200).default(""),
  statusOn: IsoDateString.nullable().default(null),
  soldMinor: NonNegative.nullable().default(null),
  personId: Uuid.nullable().default(null),
  location: Note(120).default(""),
  currency: CurrencyCode.optional(),
  notes: Note(1000).default(""),
});

export const PolicyInput = z.object({
  name: z.string().trim().min(1).max(100),
  insurer: Note(100).default(""),
  policyNo: Note(60).default(""),
  kind: z.enum(["life", "term", "health", "vehicle", "home", "travel", "other"]).default("health"),
  personId: Uuid.nullable().default(null),
  coverMinor: NonNegative.nullable().default(null),
  premiumMinor: NonNegative.nullable().default(null),
  frequency: z.enum(["monthly", "quarterly", "semiannual", "annual", "single"]).default("annual"),
  nextDueOn: IsoDateString.nullable().default(null),
  startsOn: IsoDateString.nullable().default(null),
  endsOn: IsoDateString.nullable().default(null),
  status: z.enum(["active", "lapsed", "matured", "cancelled", "claimed"]).default("active"),
  nominee: Note(100).default(""),
  currency: CurrencyCode.optional(),
  notes: Note(1000).default(""),
});

export const SinkingFundInput = z.object({
  name: z.string().trim().min(1).max(100),
  targetMinor: Positive,
  targetOn: IsoDateString.nullable().default(null),
  status: z.enum(["active", "done", "cancelled"]).default("active"),
  currency: CurrencyCode.optional(),
  notes: Note(500).default(""),
});

export const PendingInput = z.object({
  direction: z.enum(["receivable", "payable"]),
  counterparty: z.string().trim().min(1).max(100),
  personId: Uuid.nullable().default(null),
  description: Note(200).default(""),
  amountMinor: Positive,
  dueOn: IsoDateString.nullable().default(null),
  status: z.enum(["open", "settled", "written_off"]).default("open"),
  currency: CurrencyCode.optional(),
});
