import { localeFor } from "./settings.js";

/**
 * Money: an integer number of minor units (paise, cents) plus an ISO-4217 currency code.
 *
 * Rules this file exists to enforce:
 *  1. Money is NEVER a floating-point number. Amounts are `bigint` minor units everywhere
 *     (database column BIGINT, JSON as a decimal string).
 *  2. Arithmetic only happens between amounts of the same currency; mixing currencies throws.
 *  3. Parsing user text is strict about what it accepts and explicit about what it refuses.
 */

/** Number of decimal places each currency uses. Unknown codes default to 2 (see `exponentOf`). */
const EXPONENTS: Record<string, number> = {
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
  SGD: 2,
  AUD: 2,
  CAD: 2,
  CHF: 2,
  CNY: 2,
  HKD: 2,
  NZD: 2,
  SAR: 2,
  ZAR: 2,
  SEK: 2,
  NOK: 2,
  DKK: 2,
  THB: 2,
  MYR: 2,
  IDR: 2,
  PHP: 2,
  BRL: 2,
  MXN: 2,
  RUB: 2,
  TRY: 2,
  PLN: 2,
  CZK: 2,
  ILS: 2,
  EGP: 2,
  PKR: 2,
  BDT: 2,
  LKR: 2,
  NPR: 2,
  JPY: 0,
  KRW: 0,
  VND: 0,
  CLP: 0,
  ISK: 0,
  UGX: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
};

export const DEFAULT_CURRENCY = "INR";

/**
 * The number and date locale the person has chosen (set once from the household's settings). Formatting
 * is the one place a process-wide default is acceptable: it never affects arithmetic.
 */
let activeLocale: string | null = null;
export function setFormatLocale(locale: string | null | undefined): void {
  activeLocale = locale && locale.trim() !== "" ? locale.trim() : null;
}
/** The locale to format with for a currency: the chosen one, else the currency's usual one. */
export function formatLocale(currency: string): string {
  return activeLocale ?? localeFor(currency);
}

export function exponentOf(currency: string): number {
  return EXPONENTS[currency.toUpperCase()] ?? 2;
}

export function isCurrencyCode(value: string): boolean {
  return /^[A-Z]{3}$/.test(value);
}

/** 10 ** n as a bigint (n is small: 0..3 in practice). */
function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

/** A single amount of money. Immutable. */
export interface Money {
  /** Signed integer minor units. Negative = money out / liability / expense, by caller convention. */
  readonly minor: bigint;
  readonly currency: string;
}

export function money(minor: bigint | number | string, currency: string = DEFAULT_CURRENCY): Money {
  const code = currency.toUpperCase();
  if (!isCurrencyCode(code)) throw new RangeError(`Invalid currency code: ${currency}`);
  const value = typeof minor === "bigint" ? minor : BigInt(minor);
  return Object.freeze({ minor: value, currency: code });
}

/** Largest absolute amount we accept from outside (about 9.2e15 in major units for 2dp: more than any household). */
export const MAX_MINOR = 9_007_199_254_740_991n; // 2^53 - 1: stays exact if it ever passes through a JS number

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new MoneyError(`Currency mismatch: ${a.currency} vs ${b.currency}`);
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.minor + b.minor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.minor - b.minor, a.currency);
}

export function negate(a: Money): Money {
  return money(-a.minor, a.currency);
}

export function sum(items: readonly Money[], currency: string = DEFAULT_CURRENCY): Money {
  let total = 0n;
  for (const m of items) {
    if (m.currency !== currency.toUpperCase())
      throw new MoneyError(`Currency mismatch in sum: ${m.currency}`);
    total += m.minor;
  }
  return money(total, currency);
}

export function isZero(a: Money): boolean {
  return a.minor === 0n;
}

/**
 * Split an amount into `parts` pieces that add back to the exact total.
 * The remainder (in minor units) is handed out one unit at a time to the first pieces.
 */
export function allocateEvenly(a: Money, parts: number): Money[] {
  if (!Number.isInteger(parts) || parts < 1) throw new RangeError("parts must be a positive integer");
  const n = BigInt(parts);
  const sign = a.minor < 0n ? -1n : 1n;
  const abs = a.minor * sign;
  const base = abs / n;
  const remainder = Number(abs % n);
  return Array.from({ length: parts }, (_, i) =>
    money(sign * (base + (i < remainder ? 1n : 0n)), a.currency),
  );
}

/**
 * Multiply by a rational number (numerator/denominator) with round-half-away-from-zero.
 * Used for percentages (e.g. GST 18% = 18/100) without ever touching floating point.
 */
export function mulRatio(a: Money, numerator: bigint, denominator: bigint): Money {
  if (denominator === 0n) throw new MoneyError("Division by zero");
  const num = a.minor * numerator;
  const sign = num < 0n !== denominator < 0n ? -1n : 1n;
  const absNum = num < 0n ? -num : num;
  const absDen = denominator < 0n ? -denominator : denominator;
  const q = absNum / absDen;
  const r = absNum % absDen;
  const rounded = r * 2n >= absDen ? q + 1n : q;
  return money(sign * rounded, a.currency);
}

// ---------------------------------------------------------------------------------------------
// Parsing user text
// ---------------------------------------------------------------------------------------------

export interface ParseOptions {
  /**
   * How to read a lone separator that could be a decimal point or a thousands mark ("1,234" vs "1.234").
   *  - "us-in": "," groups thousands, "." is the decimal point (India, US, UK). Default.
   *  - "eu":    "." groups thousands, "," is the decimal point.
   */
  convention?: "us-in" | "eu";
}

/**
 * Parse a user- or bank-supplied amount into minor units.
 * Accepts: "1234", "1,234.56", "1,23,456.78", "₹ 1,000", "Rs. 500", "-250.5", "(250.50)" (accounting
 * negative), "250.50 Dr" / "250.50 Cr" (Cr = positive, Dr = negative), "1 234,56" with convention "eu".
 * Returns null when the text is not an unambiguous amount (we refuse rather than guess).
 */
export function parseMinor(text: string, currency: string, options: ParseOptions = {}): bigint | null {
  const convention = options.convention ?? "us-in";
  let s = text.normalize("NFKC").trim();
  // Indian bills close a whole-rupee amount with "/-" ("Rs 450/-")
  s = s.replace(/\s*(\/-|-\/)$/, "").trim();
  if (s === "") return null;

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  const suffix = /\b(dr|cr|debit|credit)\.?$/i.exec(s);
  if (suffix) {
    const tag = suffix[1]?.toLowerCase() ?? "";
    if (tag.startsWith("d")) negative = true; // Dr = money out; Cr leaves the sign as it is
    s = s.slice(0, suffix.index).trim();
  }
  // strip currency symbols / words
  s = s
    .replace(/^(rs\.?|inr|usd|eur|gbp|aed|[₹$€£¥])\s*/i, "")
    .replace(/\s*(rs\.?|inr)$/i, "")
    .trim();
  if (s.startsWith("-") || s.startsWith("−")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }
  // a sign can come before the currency symbol too: "-₹1,234.00"
  s = s.replace(/^(rs\.?|inr|usd|eur|gbp|aed|[₹$€£¥])\s*/i, "").trim();
  if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1).trim();
  }
  if (s === "") return null;

  // spaces (and thin spaces) are always accepted as grouping marks
  s = s.replace(/[\s\u00a0\u202f]/g, "");
  if (!/^[0-9.,]+$/.test(s)) return null;
  // Which mark is the decimal one is read from the text when it cannot be anything else, unless the caller said:
  // a comma followed by one or two digits is never a thousands mark ("1234,50", "12,5"), and neither is a comma
  // after dot-grouped thousands ("1.234,56"). A comma followed by exactly three digits stays a thousands mark.
  const european = !options.convention && (/^\d+,\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s));
  const group = convention === "eu" || european ? "." : ",";
  const decimal = convention === "eu" || european ? "," : ".";

  const decimalCount = s.split(decimal).length - 1;
  if (decimalCount > 1) return null;
  const [whole, frac = ""] = s.split(decimal) as [string, string?];
  if (frac.includes(group)) return null;
  // thousands marks must sit where banks put them: groups of three (1,234,567) or the Indian way, a last group of
  // three after groups of two (12,34,567). Anything else ("1,23", "12,3456", "1,2,3") is not an amount we can trust.
  if (whole.includes(group)) {
    const parts = whole.split(group);
    const last = parts[parts.length - 1] ?? "";
    const inner = parts.slice(1, -1);
    const first = (parts[0] ?? "").length;
    const western = parts.slice(1).every((p) => p.length === 3) && first <= 3;
    const indian = last.length === 3 && inner.every((p) => p.length === 2) && first <= 2;
    if (!western && !indian) return null;
  }
  const wholeDigits = whole.split(group).join("");
  if (!/^[0-9]*$/.test(wholeDigits) || (wholeDigits === "" && frac === "")) return null;
  // group marks must not be adjacent / leading-empty ("1,,2", ",5")
  if (
    whole.includes(group) &&
    whole.split(group).some((part, i) => part === "" && !(i === 0 && whole === ""))
  )
    return null;

  const exp = exponentOf(currency);
  if (frac.length > exp) {
    // allow trailing zeros beyond the currency's precision ("10.500" for 2dp), refuse real extra digits
    if (!/^0*$/.test(frac.slice(exp))) return null;
  }
  const fracPadded = (frac.slice(0, exp) + "0".repeat(exp)).slice(0, exp);
  const minor =
    BigInt(wholeDigits === "" ? "0" : wholeDigits) * pow10(exp) +
    BigInt(fracPadded === "" ? "0" : fracPadded);
  if (minor > MAX_MINOR) return null;
  return negative ? -minor : minor;
}

// ---------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------

/** Decimal string with exactly the currency's number of places, e.g. -123456n INR -> "-1234.56". */
export function toDecimalString(m: Money): string {
  const exp = exponentOf(m.currency);
  const negative = m.minor < 0n;
  const abs = negative ? -m.minor : m.minor;
  if (exp === 0) return `${negative ? "-" : ""}${abs}`;
  const unit = pow10(exp);
  const whole = abs / unit;
  const frac = (abs % unit).toString().padStart(exp, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

/** Human display using Intl (Indian grouping for INR by default). Never used for arithmetic. */
export function formatMoney(
  m: Money,
  opts: { locale?: string; signDisplay?: "auto" | "always" | "never" } = {},
): string {
  const locale = opts.locale ?? formatLocale(m.currency);
  const exp = exponentOf(m.currency);
  const negative = m.minor < 0n;
  const abs = negative ? -m.minor : m.minor;
  // Split into whole and fractional so that very large values keep exact digits.
  const unit = pow10(exp);
  const whole = abs / unit;
  const frac = abs % unit;
  const nf = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency,
    minimumFractionDigits: exp,
    maximumFractionDigits: exp,
    signDisplay: "never",
  });
  // Intl.NumberFormat accepts a decimal string for BigInt-exact formatting.
  const decimalText = exp === 0 ? whole.toString() : `${whole}.${frac.toString().padStart(exp, "0")}`;
  const body = nf.format(decimalText as unknown as number);
  const sign = opts.signDisplay ?? "auto";
  if (m.minor === 0n) return sign === "always" ? `+${body}` : body;
  if (negative) return sign === "never" ? body : `−${body}`;
  return sign === "always" ? `+${body}` : body;
}
