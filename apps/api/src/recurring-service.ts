/**
 * Recurring payments engine: generate due dates, match real transactions to them, spot price changes,
 * and find patterns in history. Every function takes a household and is safe to run repeatedly.
 */
import {
  AUTO_CONFIRM_SCORE,
  addDays,
  detectRecurring,
  type Frequency,
  type HistoryTx,
  type MatchCandidate,
  matchScore,
  occurrences,
  payeesAlike,
  type Schedule,
  SUGGEST_SCORE,
  scheduleFromDetected,
  todayIn,
  type WeekendAdjust,
} from "@financer/core";
import type pg from "pg";
import { advancePolicyAfterPayment, ensurePolicyBills } from "./policy-bill-service.js";
import { loadHouseholdSettings } from "./settings-service.js";

type Db = Pick<pg.Pool, "query">;

export interface SeriesRow {
  id: string;
  household_id: string;
  name: string;
  kind: string;
  status: string;
  account_id: string | null;
  merchant_id: string | null;
  payee: string;
  currency: string;
  amount_minor: string;
  amount_strategy: string;
  tolerance_bp: number;
  frequency: Frequency;
  day_of_month: number | null;
  second_day_of_month: number | null;
  weekday: number | null;
  month_of_year: number | null;
  every: number | null;
  unit: "weekly" | "monthly" | "yearly" | null;
  anchor_date: string | null;
  tracked_from: string;
  weekend_adjust: WeekendAdjust;
  end_mode: string;
  end_on: string | null;
  end_after_count: number | null;
  days_early: number;
  days_late: number;
  notify_days: number;
  grace_days: number;
  /** the policy whose premium this bill is, if any */
  policy_id?: string | null;
}

export const SERIES_COLUMNS = `id, household_id, policy_id, name, kind, status, account_id, merchant_id, payee, trim(currency) AS currency,
  amount_minor::text, amount_strategy, tolerance_bp, frequency, day_of_month, second_day_of_month, weekday,
  month_of_year, every, unit, to_char(anchor_date,'YYYY-MM-DD') AS anchor_date,
  to_char(tracked_from,'YYYY-MM-DD') AS tracked_from, weekend_adjust, end_mode,
  to_char(end_on,'YYYY-MM-DD') AS end_on, end_after_count, days_early, days_late, notify_days, grace_days`;

export function scheduleOf(s: SeriesRow): Schedule {
  return {
    frequency: s.frequency,
    dayOfMonth: s.day_of_month,
    secondDayOfMonth: s.second_day_of_month,
    weekday: s.weekday,
    monthOfYear: s.month_of_year,
    every: s.every,
    unit: s.unit,
    anchorDate: s.anchor_date,
    weekendAdjust: s.weekend_adjust,
  };
}

export type DerivedState = "upcoming" | "due" | "overdue" | "paid" | "skipped" | "missed";

export function derivedState(
  status: string,
  dueOn: string,
  snoozedUntil: string | null,
  graceDays: number,
  notifyDays: number,
  today: string,
): DerivedState {
  if (status === "paid" || status === "skipped" || status === "missed") return status;
  const effective = snoozedUntil && snoozedUntil > dueOn ? snoozedUntil : dueOn;
  if (today > addDays(effective, graceDays)) return "overdue";
  if (today >= addDays(effective, -notifyDays)) return "due";
  return "upcoming";
}

/** Create the due dates that should exist from the start of tracking to `horizonDays` ahead. */
export async function generateOccurrences(
  db: Db,
  s: SeriesRow,
  today: string,
  horizonDays = 75,
): Promise<number> {
  if (s.status !== "active") return 0;
  const from = s.tracked_from;
  let to = addDays(today, horizonDays);
  if (s.end_mode === "on_date" && s.end_on && s.end_on < to) to = s.end_on;
  if (from > to) return 0;

  let list = occurrences(scheduleOf(s), from, to);
  // "N payments" means N due dates in total, counted from the start of tracking
  if (s.end_mode === "after_count" && s.end_after_count) list = list.slice(0, s.end_after_count);
  if (list.length === 0) return 0;
  const res = await db.query(
    `INSERT INTO recurring_occurrences (household_id, series_id, original_due_on, due_on)
     SELECT $1, $2, o, d FROM unnest($3::date[], $4::date[]) AS t(o, d)
     ON CONFLICT (series_id, original_due_on) DO NOTHING`,
    [s.household_id, s.id, list.map((o) => o.originalDueOn), list.map((o) => o.dueOn)],
  );
  // a series that has run out of dates is finished
  if (s.end_mode === "on_date" && s.end_on && s.end_on < today) {
    await db.query("UPDATE recurring_series SET status = 'ended' WHERE id = $1 AND status = 'active'", [
      s.id,
    ]);
  }
  return res.rowCount ?? 0;
}

/** What one due date is expected to cost: the series amount, or the average/last of what was paid. */
export async function expectedFor(db: Db, s: SeriesRow, closedExpected: string | null): Promise<bigint> {
  if (closedExpected !== null) return BigInt(closedExpected);
  const fixed = BigInt(s.amount_minor);
  if (s.amount_strategy === "fixed") return fixed;
  const paid = await db.query<{ amt: string }>(
    `SELECT sum(a.allocated_minor)::text AS amt
       FROM recurring_occurrences o JOIN recurring_allocations a ON a.occurrence_id = o.id AND a.state = 'confirmed'
      WHERE o.series_id = $1 AND o.status = 'paid'
      GROUP BY o.id ORDER BY max(o.due_on) DESC LIMIT 6`,
    [s.id],
  );
  if (paid.rows.length === 0) return fixed;
  const amounts = paid.rows.map((r) => BigInt(r.amt));
  if (s.amount_strategy === "last") return amounts[0] as bigint;
  return amounts.reduce((x, y) => x + y, 0n) / BigInt(amounts.length);
}

export interface MaintainResult {
  generated: number;
  confirmed: number;
  suggested: number;
  priceChanges: number;
}

/** Close an occurrence as paid when its confirmed allocations cover the expected amount. */
async function closeIfCovered(
  db: Db,
  occurrenceId: string,
  s: SeriesRow,
  source: "auto" | "user",
): Promise<boolean> {
  const occ = await db.query<{ expected_minor: string | null; status: string; due_on: string }>(
    "SELECT expected_minor::text, status, to_char(due_on,'YYYY-MM-DD') AS due_on FROM recurring_occurrences WHERE id = $1",
    [occurrenceId],
  );
  const o = occ.rows[0];
  if (o?.status !== "scheduled") return false;
  const sum = await db.query<{ s: string }>(
    "SELECT COALESCE(sum(allocated_minor),0)::text AS s FROM recurring_allocations WHERE occurrence_id = $1 AND state = 'confirmed'",
    [occurrenceId],
  );
  const have = BigInt(sum.rows[0]?.s ?? "0");
  const expected = await expectedFor(db, s, o.expected_minor);
  const slack = (expected * BigInt(s.tolerance_bp)) / 10000n + 1n;
  if (have === 0n || have + slack < expected) return false; // partly paid: stays open
  await db.query(
    "UPDATE recurring_occurrences SET status = 'paid', expected_minor = $2, closed_at = now(), closed_source = $3 WHERE id = $1",
    [occurrenceId, expected.toString(), source],
  );
  await db.query("UPDATE recurring_series SET occurrence_count = occurrence_count + 1 WHERE id = $1", [s.id]);
  // a premium that is paid moves its policy on to the next due date
  await advancePolicyAfterPayment(db, s, o.due_on);
  return true;
}

export { closeIfCovered };

/** Record a changed price for a fixed-amount series and move its expected amount to the new figure. */
async function notePriceChange(
  db: Db,
  s: SeriesRow,
  paid: bigint,
  txId: string | null,
  on: string,
): Promise<boolean> {
  if (s.amount_strategy !== "fixed") return false;
  const was = BigInt(s.amount_minor);
  const diff = paid > was ? paid - was : was - paid;
  if (diff === 0n || diff * 100n < was) return false; // under 1%: rounding, not a price change
  await db.query(
    `INSERT INTO recurring_price_changes (household_id, series_id, effective_on, previous_minor, new_minor, transaction_id)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [s.household_id, s.id, on, was.toString(), paid.toString(), txId],
  );
  await db.query("UPDATE recurring_series SET amount_minor = $2 WHERE id = $1", [s.id, paid.toString()]);
  return true;
}

/** Link real transactions to due dates. Confident matches are confirmed; plausible ones are suggested. */
export async function matchOccurrences(
  db: Db,
  householdId: string,
  today: string,
): Promise<Omit<MaintainResult, "generated">> {
  const out = { confirmed: 0, suggested: 0, priceChanges: 0 };
  const series = await db.query<SeriesRow>(
    `SELECT ${SERIES_COLUMNS} FROM recurring_series WHERE household_id = $1 AND status = 'active'`,
    [householdId],
  );
  for (const s of series.rows) {
    const open = await db.query<{ id: string; due_on: string; expected_minor: string | null }>(
      `SELECT o.id, to_char(o.due_on,'YYYY-MM-DD') AS due_on, o.expected_minor::text
         FROM recurring_occurrences o
        WHERE o.series_id = $1 AND o.status = 'scheduled'
          AND o.due_on <= $2::date + $3::int AND o.due_on >= $2::date - 90
          AND NOT EXISTS (SELECT 1 FROM recurring_allocations a WHERE a.occurrence_id = o.id AND a.state = 'confirmed')
        ORDER BY o.due_on`,
      [s.id, today, s.days_early],
    );
    for (const occ of open.rows) {
      const lo = addDays(occ.due_on, -s.days_early);
      const hi = addDays(occ.due_on, s.days_late);
      const cands = await db.query<{
        id: string;
        posted_on: string;
        amount_minor: string;
        account_id: string;
        merchant_id: string | null;
        payee: string;
      }>(
        // an EMI, a SIP or a card bill is paid by moving money to another account: that outgoing leg is the payment,
        // and what it was paid *to* (the other account and the memo) is what identifies the bill
        `SELECT t.id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text, t.account_id, t.merchant_id,
                CASE WHEN t.is_transfer
                     THEN trim(concat_ws(' ', NULLIF(t.memo, ''), (SELECT ia.name FROM transactions it
                                                                    JOIN accounts ia ON ia.id = it.account_id
                                                                   WHERE it.transfer_group = t.transfer_group AND it.id <> t.id
                                                                   LIMIT 1)))
                     ELSE t.payee END AS payee
           FROM transactions t
          WHERE t.household_id = $1 AND t.posted_on BETWEEN $2 AND $3
            AND (NOT t.is_transfer OR (t.amount_minor < 0 AND t.kind IN ('loan_payment','investment_contribution','cc_payment')))
            AND NOT t.is_split AND t.kind <> 'reconciliation'
            AND ($4::uuid IS NULL OR t.account_id = $4)
            AND NOT EXISTS (SELECT 1 FROM recurring_allocations a WHERE a.transaction_id = t.id)
            AND NOT EXISTS (SELECT 1 FROM recurring_rejections r WHERE r.series_id = $5 AND r.transaction_id = t.id)`,
        [householdId, lo, hi, s.account_id, s.id],
      );
      const expected = await expectedFor(db, s, occ.expected_minor);
      let best: {
        id: string;
        score: number;
        amount: bigint;
        date: string;
        signals: object;
      } | null = null;
      for (const t of cands.rows) {
        const cand: MatchCandidate = {
          id: t.id,
          date: t.posted_on,
          amountMinor: BigInt(t.amount_minor),
          accountId: t.account_id,
          merchantId: t.merchant_id,
          payee: t.payee,
        };
        const m = matchScore(
          {
            dueOn: occ.due_on,
            expectedMinor: expected,
            toleranceBp: s.tolerance_bp,
            direction: s.kind === "income" ? "in" : "out",
            accountId: s.account_id,
            merchantId: s.merchant_id,
            payee: s.payee || s.name,
            daysEarly: s.days_early,
            daysLate: s.days_late,
          },
          cand,
        );
        if (m && (!best || m.score > best.score)) {
          best = {
            id: t.id,
            score: m.score,
            amount: cand.amountMinor < 0n ? -cand.amountMinor : cand.amountMinor,
            date: t.posted_on,
            signals: { ...m.signals, amountDiffMinor: m.signals.amountDiffMinor.toString() },
          };
        }
      }
      if (!best || best.score < SUGGEST_SCORE) continue;

      const confirm = best.score >= AUTO_CONFIRM_SCORE;
      try {
        await db.query("DELETE FROM recurring_allocations WHERE occurrence_id = $1 AND state = 'suggested'", [
          occ.id,
        ]);
        await db.query(
          `INSERT INTO recurring_allocations (household_id, occurrence_id, transaction_id, allocated_minor, state, source, confidence, signals, paid_on)
           VALUES ($1,$2,$3,$4,$5,'auto',$6,$7,$8)`,
          [
            householdId,
            occ.id,
            best.id,
            best.amount.toString(),
            confirm ? "confirmed" : "suggested",
            best.score,
            JSON.stringify(best.signals),
            best.date,
          ],
        );
      } catch (err) {
        if ((err as { code?: string }).code === "23505") continue; // another due date took that transaction first
        throw err;
      }
      if (confirm) {
        out.confirmed++;
        if (await notePriceChange(db, s, best.amount, best.id, best.date)) {
          out.priceChanges++;
          s.amount_minor = best.amount.toString();
        }
        await closeIfCovered(db, occ.id, s, "auto");
      } else {
        out.suggested++;
      }
    }
  }
  return out;
}

export async function maintainHousehold(db: Db, householdId: string, today: string): Promise<MaintainResult> {
  const series = await db.query<SeriesRow>(
    `SELECT ${SERIES_COLUMNS} FROM recurring_series WHERE household_id = $1 AND status = 'active'`,
    [householdId],
  );
  let generated = 0;
  for (const s of series.rows) generated += await generateOccurrences(db, s, today);
  const matched = await matchOccurrences(db, householdId, today);
  return { generated, ...matched };
}

/** Find repeating payments in the last year that are not tracked yet and store them as suggestions. */
export async function detectSuggestions(db: Db, householdId: string, today: string): Promise<number> {
  const hist = await db.query<{
    id: string;
    date: string;
    amount_minor: string;
    account_id: string;
    currency: string;
    merchant_id: string | null;
    payee: string;
  }>(
    `SELECT t.id, to_char(t.posted_on,'YYYY-MM-DD') AS date, t.amount_minor::text, t.account_id,
            trim(a.currency) AS currency, t.merchant_id, t.payee
       FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.household_id = $1 AND t.posted_on >= $2::date - 400 AND NOT t.is_transfer AND NOT t.excluded
        AND NOT t.is_split AND t.kind NOT IN ('reconciliation','cc_payment') AND t.payee <> ''
        AND a.kind NOT IN ('investment','crypto')`,
    [householdId, today],
  );
  const history: HistoryTx[] = hist.rows.map((r) => ({
    id: r.id,
    date: r.date,
    amountMinor: BigInt(r.amount_minor),
    accountId: r.account_id,
    currency: r.currency,
    merchantId: r.merchant_id,
    payee: r.payee,
  }));
  const found = detectRecurring(history).filter((d) => d.amountMinor >= 100n);
  if (found.length === 0) return 0;

  const existing = await db.query<{
    account_id: string | null;
    merchant_id: string | null;
    payee: string;
    name: string;
    currency: string;
  }>(
    "SELECT account_id, merchant_id, payee, name, trim(currency) AS currency FROM recurring_series WHERE household_id = $1",
    [householdId],
  );
  // what the payments were filed under: only a category that is itself about subscriptions makes one a subscription
  const filed = await db.query<{ id: string; name: string | null; parent: string | null }>(
    `SELECT t.id, c.name, p.name AS parent FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN categories p ON p.id = c.parent_id
      WHERE t.id = ANY($1::uuid[])`,
    [found.flatMap((d) => d.transactionIds)],
  );
  const subscriptionFiled = new Set(
    filed.rows
      .filter((r) => /subscription|streaming/i.test(`${r.name ?? ""} ${r.parent ?? ""}`))
      .map((r) => r.id),
  );
  let added = 0;
  for (const d of found) {
    // a series the owner dismissed is deleted; one they track or already have suggested is not repeated
    const dup = existing.rows.some(
      (e) =>
        e.currency === d.currency &&
        (e.account_id === d.accountId || e.account_id === null) &&
        ((d.merchantId && e.merchant_id === d.merchantId) || payeesAlike(e.payee || e.name, d.name)),
    );
    if (dup) continue;
    const sch = scheduleFromDetected(d);
    // rent, EMIs, electricity and the maid all repeat monthly too: they are bills unless filed as a subscription
    const kind =
      d.direction === "in"
        ? "income"
        : (d.frequency === "annual" || d.frequency === "monthly") &&
            d.transactionIds.filter((id) => subscriptionFiled.has(id)).length * 2 > d.transactionIds.length
          ? "subscription"
          : "bill";
    await db.query(
      `INSERT INTO recurring_series (household_id, name, kind, status, account_id, merchant_id, payee, currency, amount_minor,
          amount_strategy, frequency, day_of_month, weekday, month_of_year, anchor_date, tracked_from, manual)
       VALUES ($1,$2,$3,'suggested',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,false)`,
      [
        householdId,
        d.name.slice(0, 100),
        kind,
        d.accountId,
        d.merchantId,
        d.name.slice(0, 200),
        d.currency,
        d.amountMinor.toString(),
        d.amountStrategy,
        d.frequency,
        sch.dayOfMonth ?? null,
        sch.weekday ?? null,
        sch.monthOfYear ?? null,
        d.lastDate,
        addDays(d.lastDate, 1),
      ],
    );
    existing.rows.push({
      account_id: d.accountId,
      merchant_id: d.merchantId,
      payee: d.name,
      name: d.name,
      currency: d.currency,
    });
    added++;
  }
  return added;
}

/**
 * Daily job: keep every household's due dates and matches current, then schedule the next run.
 * Runs for all households because bills fall due whether or not anybody opens the app.
 */
export const recurringMaintainHandler: import("./jobs.js").JobHandler = async (_job, pool) => {
  const { rows } = await pool.query<{ household_id: string }>(
    "SELECT DISTINCT household_id FROM recurring_series WHERE status = 'active'",
  );
  let generated = 0;
  let confirmed = 0;
  for (const r of rows) {
    // "today" is the household's own day, not the server's
    const cfg = await loadHouseholdSettings(pool, r.household_id);
    // every active policy with a premium has its bill, so a premium can never be missed
    await ensurePolicyBills(pool, r.household_id, cfg, todayIn(cfg.timezone));
    const res = await maintainHousehold(pool, r.household_id, todayIn(cfg.timezone));
    generated += res.generated;
    confirmed += res.confirmed;
  }
  // the same daily pass looks for unlinked transfers, so imported statements pair up on their own
  const hh = await pool.query<{ id: string }>("SELECT id FROM households");
  let paired = 0;
  const { autoMatchTransfers } = await import("./transfers-service.js");
  for (const h of hh.rows) {
    const cfg = await loadHouseholdSettings(pool, h.id);
    paired += (await autoMatchTransfers(pool, h.id, todayIn(cfg.timezone))).matched;
  }
  // trusted recipes whose day has come get their cards prepared, so they are waiting; nothing is executed
  const { prepareDueRecipes } = await import("./recipes-service.js");
  const { buildRegistry } = await import("./actions/catalog.js");
  const registry = buildRegistry();
  for (const h of hh.rows) {
    const cfg = await loadHouseholdSettings(pool, h.id);
    await prepareDueRecipes(pool, registry, todayIn(cfg.timezone), h.id);
  }
  // each person's net worth for the day is recorded, so the history line has a point for every day the app ran
  const { recordNetWorth } = await import("./wealth-service.js");
  for (const h of hh.rows) {
    const cfg = await loadHouseholdSettings(pool, h.id);
    const info = await pool.query<{ currency: string }>("SELECT trim(currency) AS currency FROM households WHERE id = $1", [h.id]);
    const people = await pool.query<{ id: string }>("SELECT id FROM users WHERE household_id = $1 AND NOT disabled", [h.id]);
    for (const p of people.rows)
      await recordNetWorth(pool, {
        householdId: h.id,
        userId: p.id,
        currency: info.rows[0]?.currency ?? "INR",
        today: todayIn(cfg.timezone),
        fxLookbackDays: cfg.fxLookbackDays,
      }).catch(() => undefined);
  }
  const { enqueue } = await import("./jobs.js");
  await enqueue(
    pool,
    "recurring.maintain",
    {},
    { runAt: new Date(Date.now() + 24 * 3600_000), dedupeKey: "daily" },
  );
  return { households: rows.length, generated, confirmed, paired };
};
