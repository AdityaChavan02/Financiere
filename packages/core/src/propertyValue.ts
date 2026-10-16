/**
 * What a property has done over time, from the values recorded for it. Pure: the screens and the assistant both
 * read these figures, so a "grew 8% a year" is one calculation.
 */
export interface ValuePoint {
  /** ISO date */
  on: string;
  valueMinor: bigint;
}

export interface PropertyGrowth {
  latest: ValuePoint | null;
  /** the first recorded value (usually what it was bought for) */
  first: ValuePoint | null;
  /** percent change from the first value to the latest, one decimal; null with fewer than two points */
  totalChangePct: number | null;
  /** percent change over the last twelve months, against the value nearest to a year ago; null if none that old */
  yearChangePct: number | null;
  /** compound yearly growth since the first value; null under 90 days of history */
  perYearPct: number | null;
}

const days = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const pct = (from: bigint, to: bigint) =>
  from > 0n ? Math.round((Number(to - from) / Number(from)) * 10000) / 100 : null;

export function propertyGrowth(points: readonly ValuePoint[]): PropertyGrowth {
  const sorted = [...points].sort((a, b) => a.on.localeCompare(b.on));
  const first = sorted[0] ?? null;
  const latest = sorted[sorted.length - 1] ?? null;
  if (!first || !latest || first === latest) {
    return { latest, first, totalChangePct: null, yearChangePct: null, perYearPct: null };
  }
  const total = pct(first.valueMinor, latest.valueMinor);
  // the value closest to a year before the latest, but only if the history reaches back that far
  const yearAgo = days(latest.on, latest.on) - 365;
  const target = new Date(Date.parse(`${latest.on}T00:00:00Z`) + yearAgo * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const older = sorted.filter((p) => p.on <= target).pop();
  const span = days(first.on, latest.on);
  const perYear =
    span >= 90 && first.valueMinor > 0n && latest.valueMinor > 0n
      ? Math.round(((Number(latest.valueMinor) / Number(first.valueMinor)) ** (365 / span) - 1) * 1000) / 10
      : null;
  return {
    latest,
    first,
    totalChangePct: total,
    yearChangePct: older ? pct(older.valueMinor, latest.valueMinor) : null,
    perYearPct: perYear,
  };
}

/** What the owner has in the property: its value less what is still owed on its loan (never below zero owed). */
export function propertyEquityMinor(
  valueMinor: bigint | null,
  loanBalanceMinor: bigint | null,
): bigint | null {
  if (valueMinor === null) return null;
  const owed = loanBalanceMinor !== null && loanBalanceMinor < 0n ? -loanBalanceMinor : 0n;
  return valueMinor - owed;
}
