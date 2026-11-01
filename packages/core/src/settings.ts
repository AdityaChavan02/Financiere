/**
 * Household settings: every rule of thumb that used to be a number buried in a query or a screen.
 *
 * The principle is that nothing a person could reasonably want to change, or that differs between
 * countries and households, is written into the code. The defaults here are the only place such numbers
 * live; a household overrides any of them, and the API applies the result everywhere.
 */
import { z } from "zod";

/** The locale people in a currency's home country usually expect. Only a starting point; a household can override it. */
export const CURRENCY_DEFAULT_LOCALE: Readonly<Record<string, string>> = {
  INR: "en-IN",
  USD: "en-US",
  GBP: "en-GB",
  EUR: "en-IE",
  AED: "en-AE",
  SGD: "en-SG",
  AUD: "en-AU",
  CAD: "en-CA",
};

export const FALLBACK_LOCALE = "en-US";

/** The number-and-date locale to use: the household's own choice, else the one the currency suggests. */
export function localeFor(currency: string, chosen?: string | null): string {
  if (chosen && chosen.trim() !== "") return chosen;
  return CURRENCY_DEFAULT_LOCALE[currency] ?? FALLBACK_LOCALE;
}

const int = (min: number, max: number, def: number) => z.number().int().min(min).max(max).default(def);

export const HouseholdSettingsSchema = z.object({
  /** IANA time zone that decides what "today" and "this month" mean. */
  timezone: z.string().min(1).max(60).default("Asia/Kolkata"),
  /** BCP 47 tag for number and date formats; empty means "follow the currency". */
  locale: z.string().max(20).default(""),
  /** 1 to 12: the month the household's financial year starts in (April = 4 in India). */
  fiscalYearStartMonth: int(1, 12, 4),
  /** How many days back an exchange rate may be and still be used. */
  fxLookbackDays: int(1, 365, 30),
  /** A rate older than this many days is shown with its date. */
  fxStaleAfterDays: int(0, 365, 1),
  /** Months of history the plan averages income and spending over. */
  planBasisMonths: int(1, 12, 3),
  /** A transfer's two legs may be this many days apart and still be matched automatically (by hand, twice this). */
  transferMatchDays: int(0, 31, 4),
  /** How far, in basis points, a converted transfer may differ from what arrived (1000 = 10%). */
  transferFxToleranceBp: int(0, 5000, 1000),
  /** The same payee, amount and account within this many days looks like a duplicate charge. */
  duplicateChargeDays: int(1, 30, 3),
  /** ...but only for payments of at least this many whole currency units, so two chai payments are never "charged twice". */
  duplicateChargeMinAmount: int(0, 1_000_000, 500),
  /** A category is "running above usual" once it is this percentage of its usual (150 = one and a half times). */
  insightRisePct: int(110, 1000, 150),
  /** ...and the extra must be at least this percentage of the month's spending so small changes stay quiet. */
  insightRiseMinSharePct: int(0, 100, 5),
  /** A category must have had spending in at least this many earlier months before "above usual" means anything. */
  insightRiseMinMonths: int(1, 12, 2),
  /** One payment this share of the month's spending is called out as the biggest. */
  insightBigPaymentSharePct: int(1, 100, 20),
  /** A first-time payee is mentioned when it is at least this share of the month's spending. */
  insightNewPayeeSharePct: int(0, 100, 5),
  /** A change in the share of income kept is mentioned past this many percentage points. */
  insightSavingRateDeltaPts: int(1, 100, 8),
  /** Insights that compare "so far this month" stay quiet until this day of the month, when there is enough to compare. */
  insightMinDayOfMonth: int(1, 28, 7),
  /** "Compared with income" claims wait until this percentage of a usual month's income has arrived (a late salary is not a shortfall). */
  insightMinIncomeSharePct: int(1, 100, 50),
  /** Days of recent saving a goal or pot's pace is read from. */
  goalPaceDays: int(14, 365, 90),
  /** Months of earlier spending a budget's "typical month" and suggestions look back over. */
  budgetHistoryMonths: int(1, 24, 6),
  /** Cash above this many months of spending is "idle". */
  insightIdleCashMonths: int(1, 120, 12),
  /** Months of earlier history the insights compare this month against. */
  insightHistoryMonths: int(1, 24, 6),
  /** Fewest completed months of history before any "usual" is claimed (a half month never counts). */
  insightMinHistoryMonths: int(1, 12, 3),
  /** Show general Indian tax and GST dates as reminders (they need your accountant's confirmation; see statutoryCalendar.ts). */
  statutoryReminders: z.boolean().default(true),
  /** A log of what the voice pill and Warren do (words heard and said, steps, errors; long digit runs masked) is kept in a file on this computer so mistakes can be found. On while the voice is being tested. */
  voiceDiagnostics: z.boolean().default(true),
  /** Choosing a category for a payment also puts the household's other payments to the same payee there (undoable; payments the person chose themselves are never touched). */
  carryCategoryToSamePayee: z.boolean().default(true),
  /** Language and speech files are downloaded on their own once someone is signed in (about 250 MB, from the sources named in Settings). Off: each is downloaded only when asked for. */
  autoDownloadModels: z.boolean().default(true),
  /** Shows an estimate of the tax on this year's investment sales. Off until the owner decides to ship it on. */
  showTaxEstimates: z.boolean().default(false),
  /** Which statutory dates apply to the household: advance tax and 80C (taxpayer), Form 16 (salaried), GST and audit returns (business). */
  statutoryAudiences: z
    .array(z.enum(["taxpayer", "salaried", "business"]))
    .max(3)
    .default(["taxpayer", "salaried"]),
  /** One payment this many times the usual size of this month's payments is pointed out, so it can be marked one-time if it is. */
  insightOutlierMultiple: int(2, 1000, 10),
  /** A transfer between currencies whose own rate is this many percent away from the rate on file is pointed out (a typing slip, or a poor exchange). */
  insightFxMismatchPct: int(1, 50, 3),
  /** A saving rate at or above this share of income is shown as good (green). */
  goodSavingRatePct: int(0, 100, 20),
  /** A budget shows a warning once this share of what is available is spent. */
  budgetWarnPct: int(1, 100, 85),
  /** How many days ahead alerts look for documents, goals, policies, holdings and family dates. */
  alertLookaheadDays: int(1, 365, 30),
  /** How many days ahead alerts look for free trials ending and money owed falling due. */
  alertShortLookaheadDays: int(1, 90, 7),
  /** How many days back an alert stays visible after its date has passed. */
  alertPastDays: int(0, 90, 30),
  /** An alert is marked "soon" when its date is this many days away or fewer. */
  alertSoonDays: int(0, 60, 7),
  /** How far a fixed bill's amount may differ from what is expected and still match, in basis points (750 = 7.5%). */
  fixedBillToleranceBp: int(0, 10000, 750),
  /** The same for bills that vary (electricity, cards): a wider band, because the amount changes every month. */
  variableBillToleranceBp: int(0, 10000, 3000),
  /** Tax rates offered on invoices, in basis points (1800 = 18%). Tax rates change by law, so they are yours to set. */
  // GST 2.0 (from 22 September 2025): 5%, 18% and 40%, with 12% and 28% kept for older invoices and 0.25%/3% special rates
  taxRatesBp: z
    .array(z.number().int().min(0).max(10000))
    .min(1)
    .max(12)
    .default([0, 25, 300, 500, 1200, 1800, 2800, 4000]),
  /** The rate a new invoice line starts with, in basis points. */
  defaultTaxRateBp: z.number().int().min(0).max(10000).default(1800),
  /** Days after the issue date an invoice falls due, unless changed on the invoice. */
  invoiceDueDays: int(0, 365, 30),
  /** The household has agreed to let the assistant use a language model: what it looks up is sent to it. */
  assistantUsesModel: z.boolean().default(false),
  /**
   * Where a confirmed refund is counted: against the purchase it undoes ("original", the month and category it was
   * spent in) or as money received on the day it arrived ("received").
   */
  refundAttribution: z.enum(["original", "received"]).default("original"),
  /** A refund or reversal is looked for among purchases up to this many days before it. */
  refundLookbackDays: int(1, 365, 60),
  /** A pending purchase is matched to a statement row up to this many days away. */
  pendingMatchDays: int(0, 31, 4),
  /** An imported row is flagged as a possible duplicate when a held row has the same amount within this many days. */
  importDuplicateDays: int(0, 7, 1),
  /** Count money you owe or are owed in "left to spend" when it is due this month. */
  pendingInLeftToSpend: z.boolean().default(false),
});

export type HouseholdSettings = z.infer<typeof HouseholdSettingsSchema>;

export const SETTINGS_DEFAULTS: HouseholdSettings = HouseholdSettingsSchema.parse({});

/** The stored overrides on top of the defaults. A stored value that no longer validates falls back to its default. */
export function resolveSettings(stored: unknown): HouseholdSettings {
  const raw = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...SETTINGS_DEFAULTS };
  const shape = HouseholdSettingsSchema.shape as Record<string, z.ZodTypeAny>;
  for (const [key, schema] of Object.entries(shape)) {
    if (!(key in raw)) continue;
    const ok = schema.safeParse(raw[key]);
    if (ok.success) out[key] = ok.data;
  }
  const timezone = out.timezone as string;
  if (!isTimeZone(timezone)) out.timezone = SETTINGS_DEFAULTS.timezone;
  return out as HouseholdSettings;
}

/** Overrides a caller may send: only known keys, each validated. */
export const SettingsPatchSchema = HouseholdSettingsSchema.partial().strict();

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
