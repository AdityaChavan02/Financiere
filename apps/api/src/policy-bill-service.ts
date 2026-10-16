/**
 * A policy's premium is a bill. This keeps the two as one thing: the bill is made from the policy, follows it when
 * the premium or date changes, closes when the premium is paid (moving the policy's next due date on), and goes
 * when the policy is no longer active.
 */
import { addDays, type Frequency, nextAfter } from "@financer/core";
import type pg from "pg";
import { generateOccurrences, SERIES_COLUMNS, type SeriesRow, scheduleOf } from "./recurring-service.js";

type Db = Pick<pg.Pool, "query">;

const FREQ: Record<string, Frequency | undefined> = {
  monthly: "monthly",
  quarterly: "quarterly",
  semiannual: "semiannual",
  annual: "annual",
};

interface PolicyRow {
  id: string;
  name: string;
  insurer: string;
  status: string;
  premium: string | null;
  frequency: string;
  next_due: string | null;
  currency: string;
}

export type SyncResult = "created" | "updated" | "removed" | "none";

/** Make the policy's bill match the policy. Safe to call after any change to the policy. */
export async function syncPolicyBill(
  db: Db,
  householdId: string,
  policyId: string,
  settings: { fixedBillToleranceBp: number },
  today: string,
): Promise<{ result: SyncResult; seriesId: string | null }> {
  const p = (
    await db.query<PolicyRow>(
      `SELECT id, name, insurer, status, premium_minor::text AS premium, frequency,
              to_char(next_due_on,'YYYY-MM-DD') AS next_due, trim(currency) AS currency
         FROM policies WHERE id = $1 AND household_id = $2`,
      [policyId, householdId],
    )
  ).rows[0];
  if (!p) return { result: "none", seriesId: null };

  const existing = (
    await db.query<{ id: string }>(
      `SELECT id FROM recurring_series WHERE policy_id = $1 AND status IN ('active','paused','suggested')`,
      [policyId],
    )
  ).rows[0];

  // a bill the person cancelled is theirs to bring back; it is not made again by itself
  if (!existing) {
    const ever = await db.query("SELECT 1 FROM recurring_series WHERE policy_id = $1 LIMIT 1", [policyId]);
    if (ever.rowCount) return { result: "none", seriesId: null };
  }

  const freq = FREQ[p.frequency];
  const wanted = p.status === "active" && !!p.premium && BigInt(p.premium) > 0n && !!freq && !!p.next_due;
  if (!wanted || !freq || !p.next_due || !p.premium) {
    if (!existing) return { result: "none", seriesId: null };
    await db.query("UPDATE recurring_series SET status = 'cancelled', cancelled_on = $2 WHERE id = $1", [
      existing.id,
      today,
    ]);
    await db.query(
      `DELETE FROM recurring_occurrences o WHERE o.series_id = $1 AND o.status = 'scheduled'
          AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id)`,
      [existing.id],
    );
    return { result: "removed", seriesId: existing.id };
  }

  const [, m, d] = p.next_due.split("-").map(Number) as [number, number, number];
  const fields = {
    name: `${p.name} premium`,
    payee: p.insurer || p.name,
    amount: p.premium,
    frequency: freq,
    day: d,
    month: freq === "annual" ? m : null,
    anchor: p.next_due,
  };

  if (existing) {
    await db.query(
      `UPDATE recurring_series
          SET name = $2, payee = $3, amount_minor = $4, frequency = $5, day_of_month = $6, month_of_year = $7,
              anchor_date = $8, currency = $9,
              -- tracking starts no later than the date the policy says is next due
              tracked_from = LEAST(tracked_from, $8::date)
        WHERE id = $1`,
      [
        existing.id,
        fields.name,
        fields.payee,
        fields.amount,
        fields.frequency,
        fields.day,
        fields.month,
        fields.anchor,
        p.currency,
      ],
    );
    // dates that no longer follow the policy are dropped unless a payment is already attached to them
    await db.query(
      `DELETE FROM recurring_occurrences o WHERE o.series_id = $1 AND o.status = 'scheduled'
          AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id)`,
      [existing.id],
    );
    const s = (
      await db.query<SeriesRow>(`SELECT ${SERIES_COLUMNS} FROM recurring_series WHERE id = $1`, [existing.id])
    ).rows[0];
    if (s) await generateOccurrences(db, s, today);
    return { result: "updated", seriesId: existing.id };
  }

  const made = await db.query<{ id: string }>(
    `INSERT INTO recurring_series (household_id, name, kind, status, payee, currency, amount_minor, amount_strategy,
        tolerance_bp, frequency, day_of_month, month_of_year, anchor_date, tracked_from, policy_id, manual, notes)
     VALUES ($1,$2,'bill','active',$3,$4,$5,'fixed',$6,$7,$8,$9,$10,$10,$11,true,'Made from the policy')
     RETURNING id`,
    [
      householdId,
      fields.name,
      fields.payee,
      p.currency,
      fields.amount,
      settings.fixedBillToleranceBp,
      fields.frequency,
      fields.day,
      fields.month,
      fields.anchor,
      policyId,
    ],
  );
  const id = made.rows[0]?.id as string;
  const s = (await db.query<SeriesRow>(`SELECT ${SERIES_COLUMNS} FROM recurring_series WHERE id = $1`, [id]))
    .rows[0];
  if (s) await generateOccurrences(db, s, today);
  return { result: "created", seriesId: id };
}

/** A premium was paid: the policy's next due date is the bill's next date after the one just closed. */
export async function advancePolicyAfterPayment(
  db: Db,
  s: SeriesRow & { policy_id?: string | null },
  paidDueOn: string,
): Promise<void> {
  if (!s.policy_id) return;
  const next = nextAfter(scheduleOf(s), paidDueOn);
  await db.query(
    `UPDATE policies SET next_due_on = $2
      WHERE id = $1 AND household_id = $3 AND (next_due_on IS NULL OR next_due_on <= $4::date)`,
    [s.policy_id, next?.dueOn ?? null, s.household_id, addDays(paidDueOn, 0)],
  );
}

/** Make the bill for every active policy that has a premium and no bill yet (and never had one). */
export async function ensurePolicyBills(
  db: Db,
  householdId: string,
  settings: { fixedBillToleranceBp: number },
  today: string,
): Promise<number> {
  const ids = await db.query<{ id: string }>(
    `SELECT p.id FROM policies p
      WHERE p.household_id = $1 AND p.status = 'active' AND p.premium_minor > 0 AND p.next_due_on IS NOT NULL
        AND p.frequency <> 'single'
        AND NOT EXISTS (SELECT 1 FROM recurring_series s WHERE s.policy_id = p.id)`,
    [householdId],
  );
  let made = 0;
  for (const r of ids.rows) {
    if ((await syncPolicyBill(db, householdId, r.id, settings, today)).result === "created") made++;
  }
  return made;
}
