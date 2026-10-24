import { SETTINGS_DEFAULTS } from "./settings.js";

/**
 * Calendar dates as plain "YYYY-MM-DD" strings ("ISO dates").
 *
 * Why strings: a transaction happened on a calendar day, not at an instant. Using Date objects
 * invites time-zone shifts (a 1 April posting turning into 31 March). All helpers here are pure
 * string/integer arithmetic and never consult the machine's time zone.
 */

export type IsoDate = string;

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: string): value is IsoDate {
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function toIso(year: number, month: number, day: number): IsoDate | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

export interface DateParseOptions {
  /** For all-numeric dates like 03/04/2026: "dmy" (India, UK) or "mdy" (US). Default "dmy". */
  order?: "dmy" | "mdy";
}

/**
 * Parse the date formats banks actually produce:
 * 2026-04-03, 03/04/2026, 03-04-26, 3 Apr 2026, 03-Apr-26, Apr 3, 2026, 20260403, "03/04/2026 14:22".
 * Returns null when the text is not clearly a date (never guesses a two-digit year's century beyond
 * the 2000s window below).
 */
export function parseDate(text: string, options: DateParseOptions = {}): IsoDate | null {
  const order = options.order ?? "dmy";
  const s = text
    .trim()
    .replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,.]?\s+/i, "") // a leading weekday
    .replace(/\b(\d{1,2})(st|nd|rd|th)\b/gi, "$1") // 3rd Apr
    .replace(/[T\s]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*([ap]m)?(\s*(z|[+-]\d{2}:?\d{2}|ist|utc))?$/i, "") // a time of day
    .replace(/([A-Za-z])\./g, "$1") // Apr. 3
    .replace(/,/g, " ")
    .replace(/\s+/g, " ");
  if (s === "") return null;

  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return toIso(Number(m[1]), Number(m[2]), Number(m[3]));

  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return toIso(Number(m[1]), Number(m[2]), Number(m[3]));

  m = /^(\d{1,2})[-/. ]?([A-Za-z]{3,9})[-/. ]?(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const mon = monthNumber(m[2] ?? "");
    return mon ? toIso(fullYear(m[3] ?? ""), mon, Number(m[1])) : null;
  }

  m = /^(\d{4})[-/. ]([A-Za-z]{3,9})[-/. ](\d{1,2})$/.exec(s);
  if (m) {
    const mon = monthNumber(m[2] ?? "");
    return mon ? toIso(Number(m[1]), mon, Number(m[3])) : null;
  }

  m = /^([A-Za-z]{3,9}) (\d{1,2}) (\d{2}|\d{4})$/.exec(s);
  if (m) {
    const mon = monthNumber(m[1] ?? "");
    return mon ? toIso(fullYear(m[3] ?? ""), mon, Number(m[2])) : null;
  }

  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = fullYear(m[3] ?? "");
    const [day, month] = order === "dmy" ? [a, b] : [b, a];
    return toIso(year, month, day);
  }
  return null;
}

function monthNumber(name: string): number | undefined {
  const k = name.toLowerCase();
  return MONTHS[k.slice(0, 4)] ?? MONTHS[k.slice(0, 3)];
}

/**
 * An Excel day number (1900 date system) as a calendar day, ignoring the time of day. Null for numbers that cannot
 * be a statement date, so an amount is never mistaken for one.
 */
export function excelSerialToIso(serial: number): IsoDate | null {
  if (!Number.isFinite(serial) || serial < 25569 || serial > 73050) return null;
  const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
  return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** The Indian way to write a date: DD/MM/YYYY. Anything that is not an ISO date is returned as it was. */
export function formatDateIndia(date: IsoDate): string {
  const m = ISO_RE.exec(date);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : date;
}

/** Read a date the way a person in India writes it: numeric dates are day first. */
export function parseDateIndia(text: string): IsoDate | null {
  return parseDate(text, { order: "dmy" });
}

/** Two-digit years map to 2000-2099 (statements are recent); four-digit years pass through. */
function fullYear(y: string): number {
  return y.length === 2 ? 2000 + Number(y) : Number(y);
}

/** "2026-04" for a date. */
export function monthOf(date: IsoDate): string {
  return date.slice(0, 7);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()) as IsoDate;
}

export function startOfMonth(date: IsoDate): IsoDate {
  return `${date.slice(0, 7)}-01`;
}

export function endOfMonth(date: IsoDate): IsoDate {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return toIso(y, m, daysInMonth(y, m)) as IsoDate;
}

/** The last `n` calendar months ending with the month of `date`, oldest first: ["2026-02", ...]. */
export function lastMonths(date: IsoDate, n: number): string[] {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const idx = y * 12 + (m - 1) - i;
    out.push(`${String(Math.floor(idx / 12)).padStart(4, "0")}-${String((idx % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}

/** Today's date in a given IANA time zone (default: the household default), as an ISO date. */
export function todayIn(timeZone: string = SETTINGS_DEFAULTS.timezone, now: Date = new Date()): IsoDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parts; // en-CA formats as YYYY-MM-DD
}
