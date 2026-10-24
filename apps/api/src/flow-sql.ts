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

/** The four measures, each restricted by an extra condition (for example one month, or the same days of it). */
export function flow(extra = "TRUE") {
  return {
    income: `COALESCE(sum(l.amount_minor) FILTER (WHERE ${incomeLine} AND ${extra}), 0)`,
    spent: `COALESCE(-sum(l.amount_minor) FILTER (WHERE ${spentLine} AND ${extra}), 0)`,
    invested: `COALESCE(-sum(l.amount_minor) FILTER (WHERE ${spentLine} AND t.kind = 'investment_contribution' AND ${extra}), 0)`,
    loans: `COALESCE(-sum(l.amount_minor) FILTER (WHERE ${spentLine} AND t.kind = 'loan_payment' AND ${extra}), 0)`,
  };
}
