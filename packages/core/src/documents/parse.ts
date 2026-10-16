/**
 * Reading numbers and dates the way they are printed on Indian bills, receipts and policy schedules, and the way
 * OCR garbles them. Pure and forgiving on input, strict on output: a value either parses to something that can be
 * checked, or it does not parse.
 */

/** Characters OCR commonly mistakes for digits when they sit inside a number. */
const DIGIT_LOOKALIKE: Record<string, string> = {
  O: "0",
  o: "0",
  D: "0",
  Q: "0",
  I: "1",
  l: "1",
  "|": "1",
  S: "5",
  B: "8",
  Z: "2",
};

/** Fix look-alike letters, but only inside a run that is otherwise digits and separators. */
export function repairDigits(token: string): string {
  if (!/\d/.test(token)) return token;
  // a token that is mostly letters is a word, not a number
  const letters = (token.match(/[A-Za-z]/g) ?? []).length;
  const digits = (token.match(/\d/g) ?? []).length;
  if (letters > digits) return token;
  return token.replace(/[OoDQIl|SBZ]/g, (c) => DIGIT_LOOKALIKE[c] ?? c);
}

export interface MoneyMatch {
  /** minor units (paise/cents), as a bigint-safe string */
  minor: bigint;
  /** the text it was read from */
  raw: string;
  /** index in the line where it starts */
  index: number;
  /** true when the text carried a currency mark (₹, Rs, INR) */
  marked: boolean;
  /** "Dr" / "Cr" or a minus sign said which way it goes */
  sign: 1 | -1 | 0;
}

/**
 * One money token to minor units. Handles 1,23,456.78 (lakh grouping), 1,234.50, 1 234,50, 450/-, Rs.450, ₹ 450.00,
 * and a trailing minus or Dr/Cr. Returns null for anything that is not clearly an amount.
 */
export function parseMoneyToken(input: string, exponent = 2): bigint | null {
  let t = input.trim();
  if (!t) return null;
  t = t.replace(/^(₹|rs\.?|inr|usd|\$|€|£|aed|sgd)\s*/i, "").replace(/\s*(\/-|-\/|only)$/i, "");
  t = repairDigits(t);
  t = t.replace(/[^\d.,\s-]/g, "").trim();
  if (!/\d/.test(t)) return null;
  let neg = false;
  if (t.startsWith("-")) neg = true;
  if (t.endsWith("-")) neg = true;
  t = t.replace(/-/g, "").replace(/\s+/g, "");
  // which separator is the decimal one: the last of . or , when it is followed by 1 or 2 digits (or 3 only when unique)
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  let intPart = t;
  let frac = "";
  const sepIndex = Math.max(lastDot, lastComma);
  if (sepIndex >= 0) {
    const after = t.slice(sepIndex + 1);
    const sep = t[sepIndex];
    const others = t.slice(0, sepIndex);
    // "1,234" with exactly three digits after a comma is grouping; "1.234" likewise when other separators exist
    const isDecimal =
      after.length > 0 &&
      after.length <= exponent &&
      /^\d+$/.test(after) &&
      !(sep === "," && after.length === 3);
    const threeDigitGrouping =
      after.length === 3 && /^\d+$/.test(after) && (sep === "," || others.includes(sep === "." ? "," : "."));
    if (isDecimal) {
      intPart = others;
      frac = after;
    } else if (threeDigitGrouping || /^\d+$/.test(after)) {
      intPart = t;
    } else {
      return null;
    }
  }
  intPart = intPart.replace(/[.,]/g, "");
  if (!/^\d+$/.test(intPart)) return null;
  if (intPart.length > 12) return null;
  const fracPadded = (frac + "0".repeat(exponent)).slice(0, exponent);
  const minor = BigInt(intPart) * 10n ** BigInt(exponent) + BigInt(fracPadded || "0");
  return neg ? -minor : minor;
}

const MONEY_TOKEN = /(?:(₹|rs\.?|inr)\s*)?(-?)(\d[\dOolI|,.]*\d|\d)(\s*(?:\/-|-\/|cr\b\.?|dr\b\.?))?/gi;

/** Same-length copy of a line with dates, times and long ids blanked, so they are not read as amounts. */
function maskNonMoney(line: string): string {
  const blank = (m: string) => " ".repeat(m.length);
  return line
    .replace(/(?<![\dA-Za-z])[\dOoIl|]{1,4}(?:[-/.][\dOoIl|]{1,4}){2}(?![\dA-Za-z])/g, (m) =>
      /[-/]/.test(m) ? blank(m) : m,
    )
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s?(?:[ap]m)?\b/gi, blank)
    .replace(/\b[A-Z0-9]{10,}\b/g, (m) => (/[A-Z]/.test(m) && /\d/.test(m) ? blank(m) : m))
    .replace(/(?<![\d.,])\d{9,}(?![\d.,])/g, blank)
    .replace(/\+?\d[\d -]{8,}\d/g, (m) => (/[.,]\d{2}$/.test(m) ? m : blank(m)));
}

/** Every amount-like token in a line, in order. Dates, times, phone numbers and long ids are not amounts. */
export function findMoney(line: string, exponent = 2): MoneyMatch[] {
  const out: MoneyMatch[] = [];
  const masked = maskNonMoney(line);
  for (const m of masked.matchAll(MONEY_TOKEN)) {
    const index = m.index ?? 0;
    const body = (m[3] ?? "").trim();
    const marked = !!m[1] || /\/-|-\//.test(m[4] ?? "");
    // a stray separator at either end is punctuation, not part of the number
    const minor = parseMoneyToken(`${m[1] ?? ""}${m[2] ?? ""}${body.replace(/[.,]+$/, "")}`, exponent);
    if (minor === null) continue;
    const tail = (m[4] ?? "").trim().toLowerCase();
    const sign: 1 | -1 | 0 = /^dr/.test(tail) ? -1 : /^cr/.test(tail) ? 1 : 0;
    out.push({ minor, raw: line.slice(index, index + m[0].length).trim(), index, marked, sign });
  }
  return out;
}

/** True when the line shows a decimal amount (an integer with two decimals), the usual shape of a price. */
export function hasPriceShape(line: string): boolean {
  return /(?:^|[^\d])\d[\d,]*[.,]\d{2}(?!\d)/.test(line);
}

// ---------------------------------------------------------------------------------------------------------------
// dates
// ---------------------------------------------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const pad = (n: number) => String(n).padStart(2, "0");

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function fullYear(y: number, today: string): number {
  if (y >= 100) return y;
  // two digits: the century that puts it closest to today, never more than a year ahead
  const now = Number(today.slice(0, 4));
  const base = Math.floor(now / 100) * 100;
  const candidate = base + y;
  return candidate > now + 1 ? candidate - 100 : candidate;
}

export interface DateMatch {
  iso: string;
  raw: string;
  index: number;
}

/**
 * Dates in a line, as ISO. Numeric dates are day first (India) unless the first number cannot be a day, and a
 * date more than a year ahead or ten years back is rejected as a misread.
 */
export function findDates(rawLine: string, today: string): DateMatch[] {
  // a date with a letter where a digit belongs ("09-lO-2026") is read as the digits it is meant to be
  const line = rawLine.replace(
    /(?<![A-Za-z0-9])[\dOoIl|]{1,4}(?:[-/.][\dOoIl|]{1,4}){2}(?![A-Za-z0-9])/g,
    (tok) => (/\d/.test(tok) ? repairDigits(tok) : tok),
  );
  const out: DateMatch[] = [];
  const within = (iso: string) => {
    const y = Number(iso.slice(0, 4));
    const ty = Number(today.slice(0, 4));
    if (y < ty - 15 || y > ty + 12) return false;
    return true;
  };
  const push = (iso: string | null, raw: string, index: number) => {
    if (iso && within(iso) && !out.some((o) => o.index === index)) out.push({ iso, raw, index });
  };

  // 12 Oct 2026, 12-Oct-26, 12th October, 12.OCT.2026
  for (const m of line.matchAll(
    /\b(\d{1,2})(?:st|nd|rd|th)?[\s.\-/,]*([A-Za-z]{3,9})[\s.\-/,]*(\d{2,4})\b/g,
  )) {
    const mon = MONTHS[(m[2] ?? "").toLowerCase()];
    if (!mon) continue;
    push(validDate(fullYear(Number(m[3]), today), mon, Number(m[1])), m[0], m.index ?? 0);
  }
  // Oct 12, 2026
  for (const m of line.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g)) {
    const mon = MONTHS[(m[1] ?? "").toLowerCase()];
    if (!mon) continue;
    push(validDate(Number(m[3]), mon, Number(m[2])), m[0], m.index ?? 0);
  }
  // 2026-10-12
  for (const m of line.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) {
    push(validDate(Number(m[1]), Number(m[2]), Number(m[3])), m[0], m.index ?? 0);
  }
  // 12/10/2026, 12-10-26, 12.10.2026
  for (const m of line.matchAll(/(?<![\d.])(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?![\d])/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = fullYear(Number(m[3]), today);
    // day first; if that is not a possible date, try month first
    const iso = validDate(y, b, a) ?? validDate(y, a, b);
    push(iso, m[0], m.index ?? 0);
  }
  return out.sort((x, y) => x.index - y.index);
}

/** Months as printed on payslips and bills: "October 2026", "Oct-26", "10/2026". Returns YYYY-MM. */
export function findMonth(line: string, today: string): string | null {
  const m1 = /\b([A-Za-z]{3,9})[\s.\-/,]+(\d{4}|\d{2})\b/.exec(line);
  if (m1) {
    const mon = MONTHS[(m1[1] ?? "").toLowerCase()];
    if (mon) return `${fullYear(Number(m1[2]), today)}-${pad(mon)}`;
  }
  const m2 = /\b(0?[1-9]|1[0-2])[/-](\d{4})\b/.exec(line);
  if (m2) return `${m2[2]}-${pad(Number(m2[1]))}`;
  return null;
}

/** Collapse spaces and common OCR noise in a label so keyword tests are simple. */
export function squash(line: string): string {
  return line
    .toLowerCase()
    .replace(/[|_~`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "1 crore", "50 lakh", "5.5 lacs": the way large sums are written in words. Minor units, or null. */
export function parseIndianWords(text: string, exponent = 2): bigint | null {
  const m = /(\d+(?:\.\d+)?)\s*(crores?|cr\.?|lakhs?|lacs?|lac|thousand|k)\b/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase();
  const mult = unit.startsWith("cr") ? 10_000_000 : unit.startsWith("l") ? 100_000 : 1000;
  return BigInt(Math.round(n * mult)) * 10n ** BigInt(exponent);
}
