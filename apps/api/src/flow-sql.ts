import type pg from "pg";

/**
 * The SQL side of packages/core/src/definitions.ts: the one place that says which lines are income, which are
 * spending, and what was invested or went to loans. Home, insights, reports and the assistant all measure through
 * this, so they cannot disagree.
 *
 *   income  a credit with no category yet, or in an income category
 *   spent   a debit, less credits in expense categories (refunds and reimbursements)
 *   (a credit in a transfer category is the household's own money moving, and is neither)
 *
 * Use over: FROM ${FLOW_FROM}
 */
export const FLOW_FROM = `analytics_lines l
  JOIN transactions t ON t.id = l.transaction_id
  LEFT JOIN categories c ON c.id = l.category_id`;

const incomeLine = "(l.amount_minor > 0 AND (c.id IS NULL OR c.kind = 'income'))";
const spentLine = "(l.amount_minor < 0 OR (l.amount_minor > 0 AND c.kind = 'expense'))";

/**
 * The same lines, read from the stored rollup (migration 044) instead of the view: one row per account, day, category
 * and kind, so a history is a few thousand rows rather than every transaction. Use over: FROM ${FLOW_ROLLUP_FROM}
 * and measure with rollupFlow(), which reads the kind from the row itself.
 */
export const FLOW_ROLLUP_FROM = `analytics_rollup l
  LEFT JOIN categories c ON c.id = l.category_id`;

/** The four measures, each restricted by an extra condition (for example one month, or the same days of it). */
export function flow(extra = "TRUE", kind = "t.kind") {
  return {
    income: `COALESCE(sum(l.amount_minor) FILTER (WHERE ${incomeLine} AND ${extra}), 0)`,
    spent: `COALESCE(-sum(l.amount_minor) FILTER (WHERE ${spentLine} AND ${extra}), 0)`,
    invested: `COALESCE(-sum(l.amount_minor) FILTER (WHERE ${spentLine} AND ${kind} = 'investment_contribution' AND ${extra}), 0)`,
    loans: `COALESCE(-sum(l.amount_minor) FILTER (WHERE ${spentLine} AND ${kind} = 'loan_payment' AND ${extra}), 0)`,
  };
}

/** The same four measures, for queries over FLOW_ROLLUP_FROM. */
export function rollupFlow(extra = "TRUE") {
  return flow(extra, "l.kind");
}

/**
 * Brings the household's rollup up to date before a screen reads it. Cheap when nothing has changed; the database
 * takes the same lock the writers take, so the read never sees a half-written change.
 */
/** Throws the household's stored rollup away and refills it from the live view (a whole-household mark, then a refresh). */
export async function rebuildAnalyticsRollup(db: Pick<pg.Pool, "query">, householdId: string): Promise<void> {
  await db.query("SELECT analytics_mark_household($1)", [householdId]);
  await db.query("SELECT analytics_rollup_refresh($1)", [householdId]);
}

export async function refreshAnalyticsRollup(db: Pick<pg.Pool, "query">, householdId: string): Promise<void> {
  await db.query("SELECT analytics_rollup_refresh($1)", [householdId]);
}
