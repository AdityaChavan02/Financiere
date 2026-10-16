/**
 * Rent and lease agreements: the parties, the premises, the rent, the deposit, the dates and the terms that move the
 * numbers later (the yearly increase, the lock-in). Agreements are prose, so each term is read from the words around
 * it, and anything not found is left empty rather than guessed.
 */
import { addDays } from "../dates.js";
import type { OcrDocument } from "./ocr.js";
import { findDates, parseMoneyToken } from "./parse.js";
import type { Field, LeaseData, UnderstandOptions } from "./types.js";
import { UNCHECKED } from "./types.js";

const field = <T>(value: T, confidence: number, line: number | null): Field<T> => ({
  value,
  confidence,
  line,
});

const WORD_NUM: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  eighteen: 18,
  twenty: 20,
  "twenty-four": 24,
  "twenty four": 24,
  thirty: 30,
  "thirty-six": 36,
  "thirty six": 36,
};

function num(s: string | undefined): number | null {
  if (!s) return null;
  const t = s.toLowerCase().trim();
  if (/^\d+$/.test(t)) return Number(t);
  return WORD_NUM[t] ?? null;
}

/** First day of the month after `n` months from `iso`, minus a day: the last day of an n-month term. */
export function addMonthsEnd(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = m - 1 + n;
  const ny = y + Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const first = `${ny}-${String(nm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  // clamp to a real date (31 Jan + 1 month)
  const dt = new Date(Date.UTC(ny, nm - 1, d));
  const clamped =
    dt.getUTCMonth() === nm - 1 ? first : new Date(Date.UTC(ny, nm, 0)).toISOString().slice(0, 10);
  return addDays(clamped, -1);
}

const NAME = String.raw`([A-Z][A-Za-z.'\- ]{2,42}?)`;
const TITLE = String.raw`(?:mr\.?|mrs\.?|ms\.?|shri|smt\.?|m\/s\.?|dr\.?)?\s*`;

export function extractLease(doc: OcrDocument, o: UnderstandOptions): LeaseData {
  const ex = o.exponent ?? 2;
  const starts: number[] = [];
  let text = "";
  doc.lines.forEach((l) => {
    starts.push(text.length);
    text += `${l.text} `;
  });
  const lineOf = (offset: number): number => {
    let lo = 0;
    for (let i = 0; i < starts.length; i++) if ((starts[i] as number) <= offset) lo = i;
    return lo;
  };
  const rx = (re: RegExp) => {
    const m = re.exec(text);
    return m ? { m, line: lineOf(m.index) } : null;
  };

  // ---- parties
  let landlord: Field<string> | null = null;
  let tenant: Field<string> | null = null;
  const ll = rx(
    new RegExp(
      String.raw`\b(?:landlord|lessor|licensor|owner)(?: name)?\s*[:\-]\s*${TITLE}${NAME}(?=\s{2,}|,|\(|\.|$| tenant| lessee| licensee| address)`,
      "i",
    ),
  );
  const tn = rx(
    new RegExp(
      String.raw`\b(?:tenant|lessee|licensee)(?: name)?\s*[:\-]\s*${TITLE}${NAME}(?=\s{2,}|,|\(|\.|$| landlord| lessor| licensor| address)`,
      "i",
    ),
  );
  if (ll) landlord = field((ll.m[1] as string).trim(), 0.8, ll.line);
  if (tn) tenant = field((tn.m[1] as string).trim(), 0.8, tn.line);
  if (!landlord || !tenant) {
    // "between Mr A, aged .. (the Lessor) and Mrs B, aged .. (the Lessee)"
    const both = rx(
      new RegExp(
        String.raw`between\s+${TITLE}${NAME}\s*(?:,|\(|aged|son|daughter|wife|residing|having|r\/o)[\s\S]{0,320}?(?:lessor|landlord|licensor|owner)[\s\S]{0,260}?\band\b\s+${TITLE}${NAME}\s*(?:,|\(|aged|son|daughter|wife|residing|having|r\/o)`,
        "i",
      ),
    );
    if (both) {
      if (!landlord) landlord = field((both.m[1] as string).trim(), 0.7, both.line);
      if (!tenant) tenant = field((both.m[2] as string).trim(), 0.7, both.line);
    }
  }

  // ---- premises
  let address: Field<string> | null = null;
  // "owner of Flat No. 402, Sunrise Heights, Baner Road, Pune 411045": the unit itself, named after the owner
  const unit = rx(
    /\b(?:owner of|premises (?:being|known as|comprising)|demised premises (?:being|is))\s+((?:flat|apartment|house|shop|plot|unit|office|bungalow|villa)\b[^;]{8,160}?)(?:\.\s|\.$|;|\s+(?:hereinafter|and|which)\b)/i,
  );
  const addr =
    unit ??
    rx(
      /\b(?:situated at|located at|bearing (?:no|number)|address of the (?:premises|property)|premises (?:at|situated at)|property (?:at|address))\s*[:-]?\s*([^.;]{12,150})/i,
    );
  if (addr)
    address = field((addr.m[1] as string).trim().replace(/\s{2,}/g, " "), unit ? 0.75 : 0.65, addr.line);

  // ---- money
  const amountNear = (re: RegExp): { v: bigint; line: number } | null => {
    const hit = rx(re);
    if (!hit) return null;
    const v = parseMoneyToken(hit.m[1] as string, ex);
    return v !== null && v > 0n ? { v: v * 1n, line: hit.line } : null;
  };
  const rent = amountNear(
    /(?:monthly rent|rent per month|rent of|rent)\D{0,30}?(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i,
  );
  const deposit = amountNear(
    /(?:security deposit|refundable (?:security )?deposit|interest[- ]free (?:security )?deposit|deposit of|deposit)\D{0,40}?(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i,
  );
  const maint = amountNear(
    /(?:maintenance(?: charges)?|society charges)\D{0,30}?(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i,
  );

  // ---- dates and terms
  let startsOn: Field<string> | null = null;
  const startHit = rx(
    /(?:commenc\w+|w\.e\.f\.?|with effect from|starting (?:from|on)|effective (?:from|date)|period of \w+ months? from)\s*(?:on |the |date )?/i,
  );
  if (startHit) {
    const window = text.slice(startHit.m.index, startHit.m.index + 90);
    const d = findDates(window, o.today)[0];
    if (d) startsOn = field(d.iso, 0.8, startHit.line);
  }
  if (!startsOn) {
    const d = findDates(text, o.today)[0];
    if (d) startsOn = field(d.iso, 0.4, 0);
  }

  let termMonths: Field<number> | null = null;
  // a term is "a period of 11 (eleven) months", not "aged 58 years": prefer the wording that introduces one
  const termRe =
    /\b(\d{1,3}|eleven|twelve|eighteen|twenty[- ]four|thirty[- ]six|three|six)\s*(?:\(\s*[\w -]+\s*\)\s*)?(months?|years?)\b/gi;
  let bestTerm: { months: number; line: number; score: number } | null = null;
  for (const m of text.matchAll(termRe)) {
    const n = num((m[1] as string).replace("-", " "));
    if (n === null) continue;
    const months = /year/i.test(m[2] as string) ? n * 12 : n;
    if (months < 1 || months > 120) continue;
    const before = text.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0).toLowerCase();
    const after = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 30).toLowerCase();
    if (
      /aged\s*$|age\s*$|old\s*$/.test(before) ||
      /\block/.test(before + after) ||
      /\bnotice\b/.test(before + after)
    )
      continue;
    const score =
      /(period|term|tenure|duration)\s+of\s*(?:\w+\s*)?$/.test(before) ||
      /for\s+(a\s+)?(period|term)/.test(before)
        ? 2
        : 1;
    if (!bestTerm || score > bestTerm.score) bestTerm = { months, line: lineOf(m.index ?? 0), score };
  }
  const bt = bestTerm as { months: number; line: number; score: number } | null;
  if (bt) termMonths = field(bt.months, bt.score === 2 ? 0.8 : 0.5, bt.line);

  let lockIn: Field<number> | null = null;
  const lk = rx(
    /lock[- ]?in(?: period)?\D{0,40}?(\d{1,2}|three|six|twelve)\s*(?:\(\s*[\w -]+\s*\)\s*)?months?/i,
  );
  const lkn = lk ? num(lk.m[1]) : null;
  if (lk && lkn !== null) lockIn = field(lkn, 0.8, lk.line);

  let escalation: Field<number> | null = null;
  const esc = rx(
    /(\d{1,2}(?:\.\d+)?)\s*%\s*(?:increase|escalation|hike|enhancement|annual increase)|(?:increase|escalation|enhancement|hike)\D{0,40}?(\d{1,2}(?:\.\d+)?)\s*%/i,
  );
  if (esc) escalation = field(Number(esc.m[1] ?? esc.m[2]), 0.8, esc.line);

  let dueDay: Field<number> | null = null;
  const dd = rx(
    /(?:on or before|by|before|within)\s*(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\s*(?:day\s*)?(?:of (?:each|every|the)\s*(?:english calendar |calendar )?month)/i,
  );
  if (dd && Number(dd.m[1]) >= 1 && Number(dd.m[1]) <= 31) dueDay = field(Number(dd.m[1]), 0.8, dd.line);

  let endsOn: Field<string> | null = null;
  const endHit = rx(/(?:until|upto|up to|ending on|expir\w+ on|terminat\w+ on|till)\s*(?:on |the )?/i);
  if (endHit) {
    const d = findDates(text.slice(endHit.m.index, endHit.m.index + 80), o.today)[0];
    if (d) endsOn = field(d.iso, 0.7, endHit.line);
  }
  if (!endsOn && startsOn && termMonths)
    endsOn = field(addMonthsEnd(startsOn.value, termMonths.value), 0.6, startsOn.line);

  return {
    landlord,
    tenant,
    address,
    rentMinor: rent ? field(rent.v, 0.85, rent.line) : null,
    depositMinor: deposit ? field(deposit.v, 0.8, deposit.line) : null,
    maintenanceMinor: maint ? field(maint.v, 0.7, maint.line) : null,
    startsOn,
    endsOn,
    termMonths,
    lockInMonths: lockIn,
    escalationPct: escalation,
    rentDueDay: dueDay,
    tally: UNCHECKED,
  };
}
