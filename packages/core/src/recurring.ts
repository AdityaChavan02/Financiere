/**
 * Recurring payments: when they fall due, how a real transaction is matched to a due date, and how
 * repeating patterns are spotted in history.
 *
 * Dates are ISO strings (YYYY-MM-DD) handled in UTC so a server's time zone never shifts a due date.
 */

import { addDays } from "./dates.js";

export const FREQUENCIES = [
  "weekly",
  "biweekly",
  "semimonthly",
  "monthly",
  "quarterly",
  "semiannual",
  "annual",
  "interval",
] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export type WeekendAdjust = "none" | "before" | "after";

export interface Schedule {
  frequency: Frequency;
  /** 1..31, or -1 for "the last day of the month". Monthly, quarterly, semiannual, annual, semimonthly. */
  dayOfMonth?: number | null;
  /** Second payday for semimonthly (for example 1st and 15th). */
  secondDayOfMonth?: number | null;
  /** 0 = Sunday .. 6 = Saturday. Weekly and biweekly (biweekly also needs an anchor date). */
  weekday?: number | null;
  /** 1..12, annual only. */
  monthOfYear?: number | null;
  /** "Every N weeks/months/years", for frequency = interval. */
  every?: number | null;
  unit?: "weekly" | "monthly" | "yearly" | null;
  /** A known occurrence: biweekly and interval schedules count from it; quarterly/semiannual take its month. */
  anchorDate?: string | null;
  weekendAdjust?: WeekendAdjust;
}

const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

function lastDayOf(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

function monthDate(year: number, month1: number, dayOfMonth: number): string {
  const last = lastDayOf(year, month1);
  const day = dayOfMonth === -1 ? last : Math.min(dayOfMonth, last);
  return `${year}-${String(month1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function weekdayOf(iso: string): number {
  return new Date(toMs(iso)).getUTCDay();
}

/** Move a weekend date to the Friday before or the Monday after, per the schedule's preference. */
export function adjustForWeekend(iso: string, mode: WeekendAdjust): string {
  if (mode === "none") return iso;
  const wd = weekdayOf(iso);
  if (wd === 6) return addDays(iso, mode === "before" ? -1 : 2);
  if (wd === 0) return addDays(iso, mode === "before" ? -2 : 1);
  return iso;
}

function monthsBetween(aY: number, aM: number, bY: number, bM: number): number {
  return (bY - aY) * 12 + (bM - aM);
}

/**
 * All unadjusted occurrence dates in [from, to] inclusive, ascending. Throws RangeError for a schedule
 * that is missing what its frequency needs, so a half-filled form cannot silently produce nothing.
 */
export function rawOccurrences(s: Schedule, from: string, to: string): string[] {
  if (from > to) return [];
  const out: string[] = [];
  const need = (cond: boolean, msg: string) => {
    if (!cond) throw new RangeError(msg);
  };

  const monthStep = (step: number, startMonthAnchor: { y: number; m: number }, day: number) => {
    const [fy, fm] = from.split("-").map(Number) as [number, number];
    const [ty, tm] = to.split("-").map(Number) as [number, number];
    // walk months from a bit before `from` so a due date late in the previous month is not skipped
    let y = fy;
    let m = fm;
    for (;;) {
      if (monthsBetween(startMonthAnchor.y, startMonthAnchor.m, y, m) % step === 0) {
        const d = monthDate(y, m, day);
        if (d >= from && d <= to) out.push(d);
      }
      if (y === ty && m === tm) break;
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  };
  const anchorYM = (): { y: number; m: number } => {
    const a = s.anchorDate;
    if (a) {
      const [y, m] = a.split("-").map(Number) as [number, number];
      return { y, m };
    }
    const [y, m] = from.split("-").map(Number) as [number, number];
    return { y, m };
  };

  switch (s.frequency) {
    case "weekly": {
      need(s.weekday !== null && s.weekday !== undefined, "weekday is required for weekly");
      let d = from;
      while (weekdayOf(d) !== s.weekday) d = addDays(d, 1);
      for (; d <= to; d = addDays(d, 7)) out.push(d);
      break;
    }
    case "biweekly":
    case "interval": {
      need(!!s.anchorDate, "an anchor date is required");
      let stepDays: number;
      if (s.frequency === "biweekly") stepDays = 14;
      else {
        const n = s.every ?? 0;
        need(Number.isInteger(n) && n >= 1 && n <= 99, "interval must be 1..99");
        need(!!s.unit, "interval unit is required");
        if (s.unit === "weekly") stepDays = 7 * n;
        else {
          // months/years: step by calendar months from the anchor
          const months = s.unit === "yearly" ? 12 * n : n;
          const [ay, am, ad] = (s.anchorDate as string).split("-").map(Number) as [number, number, number];
          for (let i = 0; i < 2000; i++) {
            const idx = am - 1 + i * months;
            const y = ay + Math.floor(idx / 12);
            const m = (idx % 12) + 1;
            const d = monthDate(y, m, ad);
            if (d > to) break;
            if (d >= from) out.push(d);
          }
          return out;
        }
      }
      const anchor = s.anchorDate as string;
      const diff = Math.round((toMs(from) - toMs(anchor)) / DAY);
      const k = diff <= 0 ? 0 : Math.ceil(diff / stepDays);
      for (let d = addDays(anchor, k * stepDays); d <= to; d = addDays(d, stepDays)) {
        if (d >= from) out.push(d);
      }
      break;
    }
    case "monthly": {
      need(!!s.dayOfMonth, "day of month is required");
      monthStep(1, anchorYM(), s.dayOfMonth as number);
      break;
    }
    case "semimonthly": {
      need(!!s.dayOfMonth && !!s.secondDayOfMonth, "two days of month are required");
      monthStep(1, anchorYM(), s.dayOfMonth as number);
      monthStep(1, anchorYM(), s.secondDayOfMonth as number);
      out.sort();
      break;
    }
    case "quarterly":
    case "semiannual": {
      need(!!s.dayOfMonth, "day of month is required");
      need(!!s.anchorDate, "an anchor date is required");
      monthStep(s.frequency === "quarterly" ? 3 : 6, anchorYM(), s.dayOfMonth as number);
      break;
    }
    case "annual": {
      need(!!s.dayOfMonth && !!s.monthOfYear, "month and day are required");
      const [fy] = from.split("-").map(Number) as [number];
      const [ty] = to.split("-").map(Number) as [number];
      for (let y = fy; y <= ty; y++) {
        const d = monthDate(y, s.monthOfYear as number, s.dayOfMonth as number);
        if (d >= from && d <= to) out.push(d);
      }
      break;
    }
  }
  return [...new Set(out)].sort();
}

export interface Occurrence {
  /** The date the schedule says (never moved). */
  originalDueOn: string;
  /** The date to pay by, after weekend adjustment. */
  dueOn: string;
}

export function occurrences(s: Schedule, from: string, to: string): Occurrence[] {
  // widen the window so an adjustment that moves a date into range is not missed
  const raw = rawOccurrences(s, addDays(from, -3), addDays(to, 3));
  const mode = s.weekendAdjust ?? "none";
  return raw
    .map((d) => ({ originalDueOn: d, dueOn: adjustForWeekend(d, mode) }))
    .filter((o) => o.dueOn >= from && o.dueOn <= to);
}

/** First occurrence strictly after `date`. */
export function nextAfter(s: Schedule, date: string, horizonDays = 800): Occurrence | null {
  return occurrences(s, addDays(date, 1), addDays(date, horizonDays))[0] ?? null;
}

/** Monthly cost of a series (for "what do my subscriptions cost me a month"). Rounded half up. */
export function monthlyEquivalentMinor(amountMinor: bigint, s: Schedule): bigint {
  // payments per year as a fraction num/den
  let num = 12n;
  let den = 1n;
  switch (s.frequency) {
    case "weekly":
      num = 52n;
      break;
    case "biweekly":
      num = 26n;
      break;
    case "semimonthly":
      num = 24n;
      break;
    case "monthly":
      num = 12n;
      break;
    case "quarterly":
      num = 4n;
      break;
    case "semiannual":
      num = 2n;
      break;
    case "annual":
      num = 1n;
      break;
    case "interval": {
      const n = BigInt(Math.max(1, s.every ?? 1));
      if (s.unit === "weekly") {
        num = 52n;
        den = n;
      } else if (s.unit === "yearly") {
        num = 1n;
        den = n;
      } else {
        num = 12n;
        den = n;
      }
      break;
    }
  }
  const d = den * 12n;
  return (amountMinor * num * 2n + d) / (d * 2n);
}

// ------------------------------------------------------------------ matching
export interface MatchCandidate {
  id: string;
  date: string;
  /** Signed minor units: money out is negative. */
  amountMinor: bigint;
  accountId: string;
  merchantId: string | null;
  payee: string;
}

export interface MatchTarget {
  dueOn: string;
  expectedMinor: bigint;
  /** Allowed deviation in basis points of the expected amount (750 = 7.5%). */
  toleranceBp: number;
  /** "out" for bills and subscriptions, "in" for income. */
  direction: "out" | "in";
  accountId: string | null;
  merchantId: string | null;
  payee: string;
  daysEarly: number;
  daysLate: number;
}

export interface MatchResult {
  score: number;
  signals: {
    dateOffsetDays: number;
    amountDiffMinor: bigint;
    /** 1 for the exact amount, falling to 0 at the edge of the tolerance */
    amountScore: number;
    payeeMatch: boolean;
    merchantMatch: boolean;
  };
}

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(upi|neft|imps|pos|ach|autopay|payment|pmt|ref|txn|order)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function payeesAlike(a: string, b: string): boolean {
  const x = normalise(a);
  const y = normalise(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const xt = new Set(x.split(" ").filter((t) => t.length >= 3));
  const yt = y.split(" ").filter((t) => t.length >= 3);
  if (xt.size === 0 || yt.length === 0) return false;
  const shared = yt.filter((t) => xt.has(t)).length;
  return shared / Math.min(xt.size, yt.length) >= 0.6;
}

/**
 * Score how well a transaction pays a due date. Null means "cannot be this": wrong direction, wrong
 * account, outside the date window or outside the amount tolerance. A payee or merchant agreement is
 * required for a score high enough to confirm without asking (>= 0.8).
 */
export function matchScore(target: MatchTarget, tx: MatchCandidate): MatchResult | null {
  const outgoing = tx.amountMinor < 0n;
  if ((target.direction === "out") !== outgoing) return null;
  if (target.accountId && target.accountId !== tx.accountId) return null;

  const offset = Math.round((toMs(tx.date) - toMs(target.dueOn)) / DAY);
  if (offset < -target.daysEarly || offset > target.daysLate) return null;

  const actual = tx.amountMinor < 0n ? -tx.amountMinor : tx.amountMinor;
  const diff = actual > target.expectedMinor ? actual - target.expectedMinor : target.expectedMinor - actual;
  const allowed = (target.expectedMinor * BigInt(target.toleranceBp)) / 10000n;
  if (diff > allowed + 1n) return null;

  const merchantMatch = !!target.merchantId && target.merchantId === tx.merchantId;
  const payeeMatch = merchantMatch || payeesAlike(target.payee, tx.payee);

  const window = Math.max(1, offset < 0 ? target.daysEarly : target.daysLate);
  const dateScore = 1 - Math.abs(offset) / (window + 1);
  const amountScore =
    allowed === 0n ? (diff === 0n ? 1 : 0.5) : 1 - Number((diff * 1000n) / (allowed + 1n)) / 1000;
  const identity = payeeMatch ? 1 : 0;
  const score = 0.4 * dateScore + 0.25 * amountScore + 0.35 * identity;
  return {
    score: Math.round(score * 1000) / 1000,
    signals: { dateOffsetDays: offset, amountDiffMinor: diff, amountScore, payeeMatch, merchantMatch },
  };
}

export const AUTO_CONFIRM_SCORE = 0.8;
export const SUGGEST_SCORE = 0.5;

// ------------------------------------------------------------------ detection
export interface HistoryTx {
  id: string;
  date: string;
  amountMinor: bigint;
  accountId: string;
  currency: string;
  merchantId: string | null;
  payee: string;
}

export interface DetectedSeries {
  name: string;
  merchantId: string | null;
  accountId: string;
  currency: string;
  direction: "out" | "in";
  frequency: "weekly" | "biweekly" | "monthly" | "quarterly" | "semiannual" | "annual";
  dayOfMonth: number | null;
  weekday: number | null;
  amountMinor: bigint;
  amountMinMinor: bigint;
  amountMaxMinor: bigint;
  /** "fixed" when amounts barely move, "average" when they vary within the band. */
  amountStrategy: "fixed" | "average";
  occurrenceCount: number;
  lastDate: string;
  transactionIds: string[];
  confidence: number;
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}

function cadenceOf(gap: number): DetectedSeries["frequency"] | null {
  if (gap >= 6 && gap <= 8) return "weekly";
  if (gap >= 13 && gap <= 15) return "biweekly";
  if (gap >= 27 && gap <= 34) return "monthly";
  if (gap >= 85 && gap <= 96) return "quarterly";
  if (gap >= 175 && gap <= 190) return "semiannual";
  if (gap >= 350 && gap <= 380) return "annual";
  return null;
}

/**
 * Find repeating payments in history: the same payee (or merchant) on the same account roughly every
 * week/month/quarter/year, at a steady amount. Needs 3 occurrences (2 for annual) so a one-off pair of
 * purchases is not mistaken for a subscription.
 */
export function detectRecurring(history: readonly HistoryTx[], toleranceBp = 750): DetectedSeries[] {
  const groups = new Map<string, HistoryTx[]>();
  for (const t of history) {
    if (t.amountMinor === 0n) continue;
    const identity = t.merchantId ? `m:${t.merchantId}` : `p:${normalise(t.payee)}`;
    if (identity === "p:") continue;
    const key = `${identity}|${t.accountId}|${t.currency}|${t.amountMinor < 0n ? "out" : "in"}`;
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }

  const found: DetectedSeries[] = [];
  for (const list of groups.values()) {
    const rows = [...list].sort((a, b) => a.date.localeCompare(b.date));
    if (rows.length < 2) continue;
    const gaps: number[] = [];
    for (let i = 1; i < rows.length; i++) {
      gaps.push(
        Math.round((toMs((rows[i] as HistoryTx).date) - toMs((rows[i - 1] as HistoryTx).date)) / DAY),
      );
    }
    const med = median(gaps);
    const freq = cadenceOf(med);
    if (!freq) continue;
    const need = freq === "annual" ? 2 : 3;
    if (rows.length < need) continue;
    // every gap must be near the cadence, otherwise it is just frequent shopping
    const consistent = gaps.filter((g) => cadenceOf(g) === freq).length;
    if (consistent / gaps.length < 0.75) continue;

    const amounts = rows.map((r) => (r.amountMinor < 0n ? -r.amountMinor : r.amountMinor));
    const sorted = [...amounts].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const medAmount = sorted[Math.floor(sorted.length / 2)] as bigint;
    const min = sorted[0] as bigint;
    const max = sorted[sorted.length - 1] as bigint;
    const band = (medAmount * BigInt(toleranceBp)) / 10000n;
    const withinBand = amounts.filter(
      (a) => (a > medAmount ? a - medAmount : medAmount - a) <= band + 1n,
    ).length;
    if (withinBand / amounts.length < 0.75) continue;

    const last = rows[rows.length - 1] as HistoryTx;
    const days = rows.map((r) => Number(r.date.slice(8, 10)));
    const dayMed = Math.round(median(days));
    const first = rows[0] as HistoryTx;
    {
      const spread = max - min;
      const fixed = spread <= band / 4n + 1n;
      found.push({
        name: (rows.map((r) => r.payee).find((p) => p.trim()) ?? "Recurring payment").trim(),
        merchantId: first.merchantId,
        accountId: first.accountId,
        currency: first.currency,
        direction: first.amountMinor < 0n ? "out" : "in",
        frequency: freq,
        dayOfMonth: freq === "weekly" || freq === "biweekly" ? null : dayMed,
        weekday: freq === "weekly" || freq === "biweekly" ? weekdayOf(last.date) : null,
        amountMinor: medAmount,
        amountMinMinor: min,
        amountMaxMinor: max,
        amountStrategy: fixed ? "fixed" : "average",
        occurrenceCount: rows.length,
        lastDate: last.date,
        transactionIds: rows.map((r) => r.id),
        confidence: Math.min(1, 0.5 + 0.1 * (rows.length - need + 1) + 0.2 * (consistent / gaps.length)),
      });
    }
  }
  return found.sort((a, b) => b.confidence - a.confidence || (a.name < b.name ? -1 : 1));
}

/** Pick a schedule from a detected series (anchored on its last real date). */
export function scheduleFromDetected(d: DetectedSeries): Schedule {
  return {
    frequency: d.frequency,
    dayOfMonth: d.dayOfMonth,
    weekday: d.weekday,
    anchorDate: d.lastDate,
    monthOfYear: d.frequency === "annual" ? Number(d.lastDate.slice(5, 7)) : null,
    weekendAdjust: "none",
  };
}
