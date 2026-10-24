/**
 * Indian statutory dates a household may need to remember, as a small table of rules, not advice.
 *
 * EVERY ROW HERE NEEDS A CHARTERED ACCOUNTANT'S SIGN-OFF BEFORE IT IS TREATED AS RIGHT: dates and thresholds are
 * changed by the Finance Act and by CBDT/GSTN notifications (extensions are common), and who a date applies to
 * depends on a person's facts. The app shows these as general reminders and says so (`needsCaReview`).
 *
 * Rules are either a date that falls every year (`yearly`), or a day of every month (`monthly`). Nothing here is
 * computed from a person's figures: no tax is worked out, nothing is "advised".
 */
import { addDays, daysInMonth, type IsoDate, toIso } from "./dates.js";

export type StatutoryAudience = "everyone" | "taxpayer" | "salaried" | "business";

export type StatutoryRule = { type: "yearly"; month: number; day: number } | { type: "monthly"; day: number };

export interface StatutoryEntry {
  id: string;
  title: string;
  /** who it is for: "everyone" is shown to all; the rest only when the household has said it applies */
  applies: StatutoryAudience;
  rule: StatutoryRule;
  /** how many days before the date it starts to show; the household's alert look-ahead applies if this is smaller */
  leadDays?: number;
  /** one plain sentence for the reminder: what the date is, not what to do about the tax */
  wording: string;
  /** where the rule comes from, for the accountant to check */
  source: string;
  /** always true until a CA signs the table off */
  needsCaReview: true;
}

export const STATUTORY_CALENDAR: readonly StatutoryEntry[] = [
  {
    id: "advance-tax-q1",
    title: "Advance tax: first instalment",
    applies: "taxpayer",
    rule: { type: "yearly", month: 6, day: 15 },
    wording: "First advance-tax instalment date (15 June), for those whose tax after TDS is above the limit.",
    source: "Income-tax Act s.211 (instalments 15 Jun, 15 Sep, 15 Dec, 15 Mar)",
    needsCaReview: true,
  },
  {
    id: "advance-tax-q2",
    title: "Advance tax: second instalment",
    applies: "taxpayer",
    rule: { type: "yearly", month: 9, day: 15 },
    wording: "Second advance-tax instalment date (15 September).",
    source: "Income-tax Act s.211",
    needsCaReview: true,
  },
  {
    id: "advance-tax-q3",
    title: "Advance tax: third instalment",
    applies: "taxpayer",
    rule: { type: "yearly", month: 12, day: 15 },
    wording: "Third advance-tax instalment date (15 December).",
    source: "Income-tax Act s.211",
    needsCaReview: true,
  },
  {
    id: "advance-tax-q4",
    title: "Advance tax: last instalment",
    applies: "taxpayer",
    rule: { type: "yearly", month: 3, day: 15 },
    wording: "Last advance-tax instalment date (15 March).",
    source: "Income-tax Act s.211",
    needsCaReview: true,
  },
  {
    id: "form16",
    title: "Form 16 from your employer",
    applies: "salaried",
    rule: { type: "yearly", month: 6, day: 15 },
    wording: "Employers issue Form 16 for the year by about 15 June; it is needed to file the return.",
    source: "Income-tax Rules r.31 (Form 16 by 15 June)",
    needsCaReview: true,
  },
  {
    id: "itr-due",
    title: "Income-tax return due date",
    applies: "everyone",
    rule: { type: "yearly", month: 7, day: 31 },
    leadDays: 45,
    wording:
      "Usual last date (31 July) to file the income-tax return for the year just ended, for individuals not needing an audit.",
    source: "Income-tax Act s.139(1); the date is sometimes extended by notification",
    needsCaReview: true,
  },
  {
    id: "itr-due-audit",
    title: "Income-tax return due date, audit cases",
    applies: "business",
    rule: { type: "yearly", month: 10, day: 31 },
    leadDays: 45,
    wording: "Usual last date (31 October) for the return where accounts need an audit.",
    source: "Income-tax Act s.139(1)",
    needsCaReview: true,
  },
  {
    id: "tax-saving-year-end",
    title: "Tax-saving investments: the year ends soon",
    applies: "taxpayer",
    rule: { type: "yearly", month: 3, day: 31 },
    leadDays: 45,
    wording:
      "The financial year ends on 31 March; investments and payments meant to count for 80C, 80D or NPS must be made by then.",
    source: "Income-tax Act ss.80C, 80D, 80CCD (old tax regime)",
    needsCaReview: true,
  },
  {
    id: "gstr1",
    title: "GST: monthly sales return (GSTR-1)",
    applies: "business",
    rule: { type: "monthly", day: 11 },
    wording: "GSTR-1 is due on the 11th of each month for those filing monthly.",
    source: "CGST Rules r.59",
    needsCaReview: true,
  },
  {
    id: "gstr3b",
    title: "GST: monthly summary return and payment (GSTR-3B)",
    applies: "business",
    rule: { type: "monthly", day: 20 },
    wording: "GSTR-3B and the tax payable are due on the 20th of each month for those filing monthly.",
    source: "CGST Rules r.61",
    needsCaReview: true,
  },
];

/** Dates (within the window) the rule falls on. */
function datesOf(rule: StatutoryRule, from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  for (let idx = fy * 12 + (fm - 1); idx <= ty * 12 + (tm - 1); idx++) {
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    if (rule.type === "yearly" && m !== rule.month) continue;
    const d = rule.type === "yearly" ? rule.day : rule.day;
    const iso = toIso(y, m, Math.min(d, daysInMonth(y, m))) as IsoDate;
    if (iso >= from && iso <= to) out.push(iso);
  }
  return out;
}

export interface StatutoryReminder {
  id: string;
  /** the entry id plus the date, so each year's date can be dismissed on its own */
  key: string;
  title: string;
  wording: string;
  dueOn: IsoDate;
  source: string;
  needsCaReview: true;
}

/**
 * The statutory dates worth showing on `today`: those within `aheadDays` (or the entry's own longer lead) and those
 * that passed up to `pastDays` ago. `audiences` is who the household says it is; "everyone" entries always apply.
 */
export function statutoryReminders(
  today: IsoDate,
  audiences: readonly Exclude<StatutoryAudience, "everyone">[],
  aheadDays: number,
  pastDays: number,
): StatutoryReminder[] {
  const out: StatutoryReminder[] = [];
  for (const e of STATUTORY_CALENDAR) {
    if (e.applies !== "everyone" && !audiences.includes(e.applies)) continue;
    const ahead = Math.max(aheadDays, e.leadDays ?? 0);
    for (const dueOn of datesOf(e.rule, addDays(today, -pastDays), addDays(today, ahead)))
      out.push({
        id: e.id,
        key: `${e.id}:${dueOn}`,
        title: e.title,
        wording: e.wording,
        dueOn,
        source: e.source,
        needsCaReview: true,
      });
  }
  return out.sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.id < b.id ? -1 : 1));
}
