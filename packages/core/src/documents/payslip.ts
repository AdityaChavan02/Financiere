/**
 * Salary slips: who paid, for which month, what was earned, what was taken off, and what reached the bank. A slip
 * has to tally (gross less deductions is the net pay); when it does not, a figure was misread and the person is told
 * which sum fails, before anything is recorded.
 */
import type { OcrDocument } from "./ocr.js";
import { findMoney, findMonth, parseMoneyToken, squash } from "./parse.js";
import type { Field, PayslipData, Tally, UnderstandOptions } from "./types.js";
import { UNCHECKED } from "./types.js";

const field = <T>(value: T, confidence: number, line: number | null): Field<T> => ({
  value,
  confidence,
  line,
});

const DEDUCTION_LABEL =
  /\b(provident|p\.?f\.?|epf|vpf|tds|income tax|professional tax|prof\.? tax|p\.?t\.?|esi|e\.?s\.?i\.?|lwf|loan|advance|recovery|deduction|insurance premium|canteen|nps|gratuity contribution)\b/;
const EARNING_LABEL =
  /\b(basic|h\.?r\.?a\.?|house rent|allowance|bonus|conveyance|incentive|special|overtime|medical|l\.?t\.?a\.?|reimbursement|arrears|commission|variable|da\b|dearness|performance|shift)\b/;
const TOTAL_ROW =
  /\b(gross|total (earnings|deductions?)|net (pay|salary|amount)|take home|in hand|amount in words|rupees)\b/;

export function extractPayslip(doc: OcrDocument, o: UnderstandOptions): PayslipData {
  const ex = o.exponent ?? 2;
  const lines = doc.lines;

  let employer: Field<string> | null = null;
  for (let i = 0; i < Math.min(lines.length, 7); i++) {
    const t = (lines[i]?.text ?? "").trim();
    if (
      /\b(pvt|private|limited|ltd|llp|inc|technologies|solutions|industries|corporation|services|bank|systems|enterprises)\b/i.test(
        t,
      ) &&
      t.replace(/[^A-Za-z]/g, "").length >= 6
    ) {
      employer = field(t.replace(/\s{2,}/g, " "), i < 3 ? 0.85 : 0.65, i);
      break;
    }
  }
  if (!employer && lines[0]) employer = field(lines[0].text.trim(), 0.4, 0);

  let employee: Field<string> | null = null;
  let month: Field<string> | null = null;
  let gross: Field<bigint> | null = null;
  let deductionsTotal: Field<bigint> | null = null;
  let net: Field<bigint> | null = null;
  const earnings: { name: string; amountMinor: bigint }[] = [];
  const deductions: { name: string; amountMinor: bigint }[] = [];

  /** The amount belonging to a label: in the same cell, else the next cell of the row, else the row's last amount. */
  const amountOf = (i: number, label: RegExp): bigint | null => {
    const l = lines[i];
    if (!l) return null;
    const cells = l.cells.length > 1 ? l.cells : l.text.trim().split(/\s{2,}/);
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c] as string;
      if (!label.test(squash(cell))) continue;
      const here = findMoney(cell, ex).filter((x) => x.minor >= 0n);
      if (here.length > 0) return (here[here.length - 1] as { minor: bigint }).minor;
      const next = parseMoneyToken((cells[c + 1] ?? "").trim(), ex);
      if (next !== null && next >= 0n) return next;
    }
    const m = findMoney(l.text, ex).filter((x) => x.minor >= 0n);
    const last = m[m.length - 1];
    if (last) return last.minor;
    const nx = findMoney(lines[i + 1]?.text ?? "", ex);
    return nx.length === 1 && (nx[0] as { minor: bigint }).minor >= 0n
      ? (nx[0] as { minor: bigint }).minor
      : null;
  };

  lines.forEach((l, i) => {
    const s = squash(l.text);
    if (!employee) {
      const m =
        /\b(?:employee name|name of (?:the )?employee|emp name|name)\s*[:-]\s*([A-Za-z][A-Za-z .'-]{2,40})/i.exec(
          l.text,
        );
      if (m && !/\b(bank|designation|department|pan|uan|ifsc)\b/i.test(m[1] as string))
        employee = field((m[1] as string).replace(/\s{2,}.*$/, "").trim(), 0.8, i);
    }
    if (!month && /\b(pay ?slip|salary|month|period|pay period|for the month)\b/.test(s)) {
      const mm = findMonth(l.text, o.today);
      if (mm) month = field(mm, 0.85, i);
    }
    const GROSS = /\b(gross (earnings|salary|pay|total)|total earnings|gross)\b/;
    const DEDUCTIONS = /\btotal deductions?\b/;
    const NET =
      /\b(net pay|net salary|net amount payable|net payable|take home|in hand|net (earnings|amount))\b/;
    if (!gross && GROSS.test(s)) {
      const v = amountOf(i, GROSS);
      if (v !== null) gross = field(v, 0.85, i);
    }
    if (!deductionsTotal && DEDUCTIONS.test(s)) {
      const v = amountOf(i, DEDUCTIONS);
      if (v !== null) deductionsTotal = field(v, 0.85, i);
    }
    if (NET.test(s)) {
      const v = amountOf(i, NET);
      if (v !== null) net = field(v, 0.9, i);
    }
    if (TOTAL_ROW.test(s)) return;
    // component rows: label and amount pairs across the row; a wide slip has earnings left, deductions right
    const cells = l.cells.length > 1 ? l.cells : l.text.trim().split(/\s{2,}/);
    for (let c = 0; c < cells.length - 1; c++) {
      const label = (cells[c] as string).trim();
      const amt = parseMoneyToken((cells[c + 1] as string).trim(), ex);
      if (!/[A-Za-z]{2,}/.test(label) || amt === null || /\d{3,}/.test(label)) continue;
      const ls = squash(label);
      if (DEDUCTION_LABEL.test(ls)) deductions.push({ name: label, amountMinor: amt });
      else if (EARNING_LABEL.test(ls)) earnings.push({ name: label, amountMinor: amt });
      c++;
    }
  });

  // ---- the sums that must hold
  const sum = (xs: { amountMinor: bigint }[]) => xs.reduce((s, x) => s + x.amountMinor, 0n);
  const g = gross as Field<bigint> | null;
  const d = deductionsTotal as Field<bigint> | null;
  const n = net as Field<bigint> | null;
  let tally: Tally = UNCHECKED;
  if (g && n) {
    const dd = d ? d.value : deductions.length > 0 ? sum(deductions) : null;
    if (dd !== null) {
      const expected = g.value - dd;
      const diff = n.value - expected;
      tally =
        diff === 0n
          ? {
              status: "ok",
              expectedMinor: expected,
              foundMinor: n.value,
              differenceMinor: 0n,
              message: "Gross pay less deductions equals the net pay.",
            }
          : {
              status: "mismatch",
              expectedMinor: expected,
              foundMinor: n.value,
              differenceMinor: diff,
              message:
                "Gross pay less deductions does not equal the net pay. A figure may have been misread.",
            };
    }
  }
  if (tally.status === "unchecked" && g && earnings.length > 0) {
    const e = sum(earnings);
    tally =
      e === g.value
        ? {
            status: "ok",
            expectedMinor: e,
            foundMinor: g.value,
            differenceMinor: 0n,
            message: "The earnings add up to the gross pay.",
          }
        : {
            status: "mismatch",
            expectedMinor: e,
            foundMinor: g.value,
            differenceMinor: g.value - e,
            message: "The earnings listed do not add up to the gross pay.",
          };
  }

  // when the slip names no gross but the parts and the net exist, the parts fill in the gap
  const grossOut = g ?? (earnings.length > 0 ? field(sum(earnings), 0.5, null) : null);
  const dedOut = d ?? (deductions.length > 0 ? field(sum(deductions), 0.5, null) : null);
  return {
    employer,
    employee,
    month,
    grossMinor: grossOut,
    deductionsMinor: dedOut,
    netMinor: n,
    earnings,
    deductions,
    tally,
  };
}
