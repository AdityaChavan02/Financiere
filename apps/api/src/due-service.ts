/**
 * What is due, what is overdue and what only looks paid: ONE definition, read by the home screen, the insights, the
 * bell and the assistant, so the four never disagree about how many bills are late.
 *
 * An occurrence is open when it is scheduled, its series is active, nobody has confirmed a payment against it, and it is
 * not snoozed. It is overdue when it is open and its date has passed. If a payment that looks like it was found but not
 * yet confirmed, it is "looks paid": asked about, not called late.
 */
import type pg from "pg";
import { addDays } from "@financer/core";

/** Kinds of recurring item that are money going out (the rest is income). */
export const PAY_KINDS = new Set(["bill", "subscription", "installment"]);
const LOOKBACK_DAYS = 60;

export interface DueRow {
  id: string;
  seriesId: string;
  name: string;
  kind: string;
  dueOn: string;
  /** what is expected this time: the occurrence's own amount, else the series' */
  amountMinor: string;
  currency: string;
  notifyDays: number;
  /** the amount of a payment that looks like this one, waiting for a yes */
  looksPaidMinor: string | null;
  /** the days after the due date before a bill is late (set on the bill) */
  graceDays: number;
  overdue: boolean;
}

export async function dueItems(
  pool: Pick<pg.Pool, "query">,
  who: { householdId: string; userId: string },
  today: string,
  aheadDays: number,
): Promise<DueRow[]> {
  const { rows } = await pool.query<{
    id: string;
    series_id: string;
    name: string;
    kind: string;
    due_on: string;
    amount: string;
    currency: string;
    notify_days: number;
    grace_days: number;
    looks_paid: string | null;
  }>(
    `SELECT o.id, s.id AS series_id, s.name, s.kind, to_char(o.due_on,'YYYY-MM-DD') AS due_on,
            COALESCE(o.expected_minor, s.amount_minor)::text AS amount, trim(s.currency) AS currency, s.notify_days, s.grace_days,
            (SELECT x.allocated_minor::text FROM recurring_allocations x
              WHERE x.occurrence_id = o.id AND x.state = 'suggested' LIMIT 1) AS looks_paid
       FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
      WHERE o.household_id = $1 AND o.status = 'scheduled' AND s.status = 'active'
        AND o.due_on <= $3::date + $4::int AND o.due_on >= $3::date - ${LOOKBACK_DAYS}
        AND (o.snoozed_until IS NULL OR o.snoozed_until <= $3::date)
        AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state = 'confirmed')
        AND ($2::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($2::uuid)))
      ORDER BY o.due_on, s.name`,
    [who.householdId, who.userId, today, aheadDays],
  );
  return rows.map((r) => ({
    id: r.id,
    seriesId: r.series_id,
    name: r.name,
    kind: r.kind,
    dueOn: r.due_on,
    amountMinor: r.amount,
    currency: r.currency,
    notifyDays: r.notify_days,
    looksPaidMinor: r.looks_paid,
    graceDays: r.grace_days,
    // late only after the bill's grace days, as the recurring list counts it
    overdue: today > addDays(r.due_on, r.grace_days),
  }));
}

/** Bills that are late, in the household's currency, leaving out those that only await a confirming yes. */
export function overdueSummary(
  rows: readonly DueRow[],
  currency: string,
): { count: number; amountMinor: bigint } {
  let count = 0;
  let amountMinor = 0n;
  for (const r of rows)
    if (r.overdue && PAY_KINDS.has(r.kind) && r.currency === currency && r.looksPaidMinor === null) {
      count++;
      amountMinor += BigInt(r.amountMinor);
    }
  return { count, amountMinor };
}

/** Payments that look like a bill but wait for a yes. */
export const looksPaidCount = (rows: readonly DueRow[]): number =>
  rows.filter((r) => r.looksPaidMinor !== null).length;
