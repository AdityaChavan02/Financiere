/**
 * Currency conversion with exact integer arithmetic.
 *
 * A rate is stored as a decimal string with up to 10 places ("83.2540000000") and carried as a bigint
 * scaled by 10^10, so converting never goes through a floating-point number. Currencies have different
 * numbers of minor-unit digits (INR 2, JPY 0, KWD 3); conversion accounts for that.
 */
import { exponentOf } from "./money.js";

export const RATE_SCALE_DIGITS = 10;
const RATE_SCALE = 10n ** BigInt(RATE_SCALE_DIGITS);

/** Parse "83.254" into a scaled bigint; null when it is not a positive finite decimal. */
export function parseRate(text: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,10}))?$/.exec(text.trim());
  if (!m) return null;
  const whole = BigInt(m[1] as string);
  const frac = BigInt(((m[2] ?? "") + "0".repeat(RATE_SCALE_DIGITS)).slice(0, RATE_SCALE_DIGITS));
  const v = whole * RATE_SCALE + frac;
  return v > 0n ? v : null;
}

export function formatRate(scaled: bigint): string {
  const whole = scaled / RATE_SCALE;
  const frac = (scaled % RATE_SCALE).toString().padStart(RATE_SCALE_DIGITS, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** 1 / rate, kept at the same scale (used when only the opposite pair is known). */
export function invertRate(scaled: bigint): bigint {
  return (RATE_SCALE * RATE_SCALE + scaled / 2n) / scaled;
}

/**
 * Convert `amountMinor` of `from` into `to` at `rateScaled` (units of `to` per one unit of `from`).
 * Rounds half away from zero to the target's minor unit.
 */
export function convertMinor(amountMinor: bigint, from: string, to: string, rateScaled: bigint): bigint {
  if (from === to) return amountMinor;
  const shift = exponentOf(to) - exponentOf(from);
  let num = amountMinor * rateScaled;
  let den = RATE_SCALE;
  if (shift > 0) num *= 10n ** BigInt(shift);
  else if (shift < 0) den *= 10n ** BigInt(-shift);
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = (abs * 2n + den) / (den * 2n);
  return neg ? -q : q;
}

export interface RateRow {
  from: string;
  to: string;
  date: string;
  rate: bigint;
}

/**
 * Pick the rate to use for `from`->`to` on `date`: an exact day, else the most recent earlier rate within
 * `lookbackDays` (weekends and holidays), checking the inverse pair too. Returns null when there is none:
 * callers must show "no rate" rather than silently treating the currencies as equal.
 */
export function pickRate(
  rows: readonly RateRow[],
  from: string,
  to: string,
  date: string,
  lookbackDays = 7,
): { rate: bigint; date: string; inverted: boolean } | null {
  if (from === to) return { rate: RATE_SCALE, date, inverted: false };
  const earliest = new Date(`${date}T00:00:00Z`);
  earliest.setUTCDate(earliest.getUTCDate() - lookbackDays);
  const floor = earliest.toISOString().slice(0, 10);
  let best: { rate: bigint; date: string; inverted: boolean } | null = null;
  for (const r of rows) {
    if (r.date > date || r.date < floor) continue;
    const direct = r.from === from && r.to === to;
    const inverse = r.from === to && r.to === from;
    if (!direct && !inverse) continue;
    // a later date wins; on the same date a direct quote beats an inverted one
    const better =
      !best || r.date > best.date || (r.date === best.date && best.inverted && direct);
    if (better) best = { rate: direct ? r.rate : invertRate(r.rate), date: r.date, inverted: inverse };
  }
  return best;
}
