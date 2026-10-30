/**
 * UI-side money helpers. All arithmetic stays in `@financer/core` (bigint minor units);
 * this file only adapts API strings and form text to and from it.
 */
import {
  DEFAULT_CURRENCY,
  formatDateIndia,
  formatLocale,
  formatMoney,
  money,
  parseMinor,
} from "@financer/core";

export function fmt(
  minor: string | bigint,
  currency: string,
  signDisplay: "auto" | "always" | "never" = "auto",
): string {
  return formatMoney(money(BigInt(minor), currency), { signDisplay });
}

/** Compact form for charts and tight spaces: 1.2L / 3.4Cr in INR, 1.2K / 3.4M elsewhere. */
export function fmtCompact(minor: string | bigint, currency: string): string {
  const exp = currency === "JPY" || currency === "KRW" ? 0 : 2;
  const value = Number(BigInt(minor)) / 10 ** exp;
  const abs = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  const locale = formatLocale(currency);
  const symbol =
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    })
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value ?? "";
  // lakh and crore for people whose locale groups numbers that way (en-IN, hi-IN ...), thousands and millions otherwise
  if (/-IN$/i.test(locale)) {
    if (abs >= 1e7) return `${sign}${symbol}${trim(abs / 1e7)}Cr`;
    if (abs >= 1e5) return `${sign}${symbol}${trim(abs / 1e5)}L`;
    if (abs >= 1e3) return `${sign}${symbol}${trim(abs / 1e3)}K`;
  } else {
    if (abs >= 1e9) return `${sign}${symbol}${trim(abs / 1e9)}B`;
    if (abs >= 1e6) return `${sign}${symbol}${trim(abs / 1e6)}M`;
    if (abs >= 1e3) return `${sign}${symbol}${trim(abs / 1e3)}K`;
  }
  return `${sign}${symbol}${Math.round(abs)}`;
}

function trim(n: number): string {
  return n >= 100
    ? n.toFixed(0)
    : n >= 10
      ? n.toFixed(1).replace(/\.0$/, "")
      : n.toFixed(2).replace(/0$/, "").replace(/\.$/, "");
}

/** Form text -> minor units, or null when it is not a clear amount. Always positive; the caller applies the sign. */
export function parseAmountText(text: string, currency: string): bigint | null {
  const v = parseMinor(text, currency);
  return v === null ? null : v < 0n ? -v : v;
}

export function minorToInputText(minor: bigint, currency: string): string {
  const abs = minor < 0n ? -minor : minor;
  const exp = currency === "JPY" || currency === "KRW" ? 0 : currency === "KWD" || currency === "BHD" ? 3 : 2;
  if (exp === 0) return abs.toString();
  const unit = 10n ** BigInt(exp);
  return `${abs / unit}.${(abs % unit).toString().padStart(exp, "0")}`;
}

export function monthLabel(month: string, style: "short" | "long" = "short"): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(formatLocale(DEFAULT_CURRENCY), {
    month: style,
    year: style === "long" ? "numeric" : "2-digit",
    timeZone: "UTC",
  });
}

/** Every date a person sees: DD/MM/YYYY, the Indian way, whatever the browser language is. */
export function dateLabel(iso: string): string {
  return formatDateIndia(iso);
}

/** Whole days between an ISO date (YYYY-MM-DD) and today (or `today`); never negative. Used to say how old a price or rate is. */
export function daysOld(iso: string, today: string = new Date().toISOString().slice(0, 10)): number {
  const a = Date.parse(`${iso}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / 86_400_000)) : 0;
}
