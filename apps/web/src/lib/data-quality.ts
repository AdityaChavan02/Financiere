import { daysOld, dateLabel } from "@/lib/money";

/** What the server says about how far to trust the figures (apps/api/src/data-quality.ts). */
export interface DataQualityInfo {
  uncategorisedShare: number;
  uncategorisedCount: number;
  uncountedForeign: number;
  lastTransactionDate: string | null;
}

export interface QualityNote {
  id: "foreign" | "unsorted" | "stale";
  text: string;
  /** where the person can fix it */
  to: string;
  action: string;
}

/**
 * The reasons a total on the home or insights screen may be quietly wrong, in plain words, most serious first.
 * Nothing is said when the books look complete, so the note is rare and means something when it shows.
 */
export function qualityNotes(q: DataQualityInfo | undefined, asOf: string): QualityNote[] {
  if (!q) return [];
  const out: QualityNote[] = [];
  if (q.uncountedForeign > 0)
    out.push({
      id: "foreign",
      text: `${q.uncountedForeign} ${q.uncountedForeign === 1 ? "payment is" : "payments are"} in another currency with no exchange rate yet, so ${q.uncountedForeign === 1 ? "it is" : "they are"} left out of every total.`,
      to: "/accounts",
      action: "Add a rate",
    });
  // a handful of unsorted lines is normal; a large share changes what the spending picture says
  if (q.uncategorisedCount >= 5 && q.uncategorisedShare >= 0.25)
    out.push({
      id: "unsorted",
      text: `${Math.round(q.uncategorisedShare * 100)}% of your payments in the last 90 days are not in a category, so the spending breakdown is incomplete.`,
      to: "/transactions",
      action: "Sort them",
    });
  if (q.lastTransactionDate && daysOld(q.lastTransactionDate, asOf) > 21)
    out.push({
      id: "stale",
      text: `Your newest transaction is from ${dateLabel(q.lastTransactionDate)}. Anything since then is not in these figures.`,
      to: "/import",
      action: "Import a statement",
    });
  return out;
}
