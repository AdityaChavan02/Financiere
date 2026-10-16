/**
 * What real bank statements do that a tidy ledger does not: money comes back (a UPI reversal, a refund, a
 * cashback), the same row arrives twice (a CSV and then a PDF of one month), and a purchase shows as pending
 * before it posts. Pure functions that say whether two rows are probably the same event; the API decides what
 * to do with the answer, and a person confirms anything that changes a figure.
 */
import { normalizeText } from "./rules.js";

/** Words that make a credit read as money coming back rather than new income. */
const RETURN_WORDS =
  /\b(refund(ed)?|reversal|reversed|rev|chargeback|cashback|cash back|rrn|failed|cancelled|canceled|returned|return)\b/i;

/** Words in a narration that say how the money moved, not who it moved to. */
const GENERIC = new Set([
  "upi",
  "pay",
  "payment",
  "payments",
  "to",
  "from",
  "refund",
  "reversal",
  "rev",
  "cashback",
  "back",
  "cash",
  "ref",
  "txn",
  "bank",
  "ltd",
  "pvt",
  "india",
  "limited",
  "imps",
  "neft",
  "rtgs",
  "debit",
  "credit",
  "card",
  "pos",
  "ecom",
  "the",
  "and",
  "for",
  "ybl",
  "okhdfcbank",
  "oksbi",
  "okaxis",
  "okicici",
  "paytm",
  "failed",
  "return",
  "returned",
  "cancelled",
  "canceled",
  "chargeback",
  "order",
  "id",
  "no",
  "dr",
  "cr",
  "by",
  "transfer",
  "purchase",
]);

export function mentionsReturn(text: string): boolean {
  return RETURN_WORDS.test(text);
}

/** The words that identify who or what a narration is about. */
export function payeeTokens(text: string): string[] {
  const out = new Set<string>();
  for (const w of normalizeText(text).split(/[^a-z0-9]+/)) {
    if (w.length < 3 || GENERIC.has(w) || /^\d+$/.test(w)) continue;
    // reference numbers (a long run of digits mixed in) say nothing about the payee
    if (/\d{4,}/.test(w)) continue;
    out.add(w);
  }
  return [...out];
}

/** 0 to 1: how much of the shorter narration's identifying words the other one shares. */
export function payeeSimilarity(a: string, b: string): number {
  const ta = payeeTokens(a);
  const tb = payeeTokens(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const sb = new Set(tb);
  const shared = ta.filter((w) => sb.has(w)).length;
  return shared / Math.min(ta.length, tb.length);
}

const days = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export interface RefundSide {
  /** payee and memo joined */
  text: string;
  date: string;
  /** a positive amount for the refund; the purchase's absolute amount for the original */
  amountMinor: bigint;
}

export interface RefundCandidate extends RefundSide {
  id: string;
  /** what of the purchase is not yet offset by another refund */
  remainingMinor: bigint;
}

export interface RefundMatch {
  id: string;
  score: number;
  /** the part of the refund that offsets this purchase */
  amountMinor: bigint;
  reason: string;
}

/**
 * How well one purchase explains one credit, or null when it cannot. Two independent signals are needed
 * (the same amount, the same payee, or the words of a return): one alone is a coincidence. The purchase must
 * come first, within the look-back, and have room left for the refund.
 */
export function scoreRefund(
  refund: RefundSide,
  original: RefundCandidate,
  lookbackDays: number,
): RefundMatch | null {
  const gap = days(original.date, refund.date);
  if (gap < 0 || gap > lookbackDays) return null;
  if (refund.amountMinor <= 0n || original.remainingMinor <= 0n) return null;
  const exact = refund.amountMinor === original.remainingMinor || refund.amountMinor === original.amountMinor;
  // a credit larger than what is left of the purchase cannot be its refund
  if (refund.amountMinor > original.remainingMinor) return null;
  const sim = payeeSimilarity(refund.text, original.text);
  const word = mentionsReturn(refund.text);
  const signals = (exact ? 1 : 0) + (sim >= 0.5 ? 1 : 0) + (word ? 1 : 0);
  if (signals < 2) return null;
  const score = (exact ? 3 : 0) + (sim >= 0.5 ? 3 : sim > 0 ? 1 : 0) + (word ? 2 : 0) + (gap <= 2 ? 1 : 0);
  const why = [
    exact ? "same amount" : "",
    sim >= 0.5 ? "same payee" : "",
    word ? "narration says refund or reversal" : "",
  ]
    .filter(Boolean)
    .join(", ");
  return {
    id: original.id,
    score,
    amountMinor: refund.amountMinor,
    reason: `${why}; ${gap === 0 ? "same day" : `${gap} day${gap === 1 ? "" : "s"} later`}`,
  };
}

/** The one purchase a credit most likely undoes, or null when nothing fits or two fit equally well. */
export function chooseRefund(
  refund: RefundSide,
  candidates: RefundCandidate[],
  lookbackDays: number,
): RefundMatch | null {
  const scored = candidates
    .map((c) => ({ m: scoreRefund(refund, c, lookbackDays), gap: days(c.date, refund.date) }))
    .filter((x): x is { m: RefundMatch; gap: number } => x.m !== null)
    .sort((a, b) => b.m.score - a.m.score || a.gap - b.gap);
  const best = scored[0];
  if (!best) return null;
  const next = scored[1];
  if (next && next.m.score === best.m.score && next.gap === best.gap) return null; // ambiguous: ask, do not guess
  return best.m;
}

// ---------------------------------------------------------------------------------------------------------------
// the same row twice
// ---------------------------------------------------------------------------------------------------------------

export interface RowIdentity {
  text: string;
  date: string;
  amountMinor: bigint;
}

export interface DuplicateVerdict {
  /** same amount, a close date and the same payee: very likely one event */
  strong: boolean;
  reason: string;
}

/** Whether a newly imported row may be one already held (same amount, dates close). Null when plainly different. */
export function judgeDuplicate(a: RowIdentity, b: RowIdentity, windowDays: number): DuplicateVerdict | null {
  if (a.amountMinor !== b.amountMinor) return null;
  const gap = Math.abs(days(a.date, b.date));
  if (gap > windowDays) return null;
  const sim = payeeSimilarity(a.text, b.text);
  const blank = payeeTokens(a.text).length === 0 || payeeTokens(b.text).length === 0;
  const strong = sim >= 0.5;
  const parts = [`same amount`, gap === 0 ? "same day" : `${gap} day${gap === 1 ? "" : "s"} apart`];
  if (strong) parts.push("same payee");
  else if (blank) parts.push("one has no payee to compare");
  return { strong, reason: parts.join(", ") };
}

// ---------------------------------------------------------------------------------------------------------------
// pending until it posts
// ---------------------------------------------------------------------------------------------------------------

export interface PendingRow {
  id: string;
  text: string;
  date: string;
  amountMinor: bigint;
}

/**
 * Which pending purchase a statement row has now posted, or null. Same amount, within the window, the same
 * payee preferred, nearest date next; a pending purchase is claimed once.
 */
export function matchPending(row: RowIdentity, pending: PendingRow[], windowDays: number): PendingRow | null {
  const fits = pending
    .filter((p) => p.amountMinor === row.amountMinor && Math.abs(days(p.date, row.date)) <= windowDays)
    .map((p) => ({ p, sim: payeeSimilarity(row.text, p.text), gap: Math.abs(days(p.date, row.date)) }))
    .sort((a, b) => b.sim - a.sim || a.gap - b.gap);
  return fits[0]?.p ?? null;
}
