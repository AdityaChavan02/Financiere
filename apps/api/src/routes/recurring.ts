/**
 * Recurring payments: bills, subscriptions, income and instalments.
 *
 * A series says "this repeats like so"; occurrences are its individual due dates; allocations tie a real
 * transaction to a due date. The engine in recurring-service.ts keeps these in step with the ledger.
 */
import {
  addDays,
  IsoDateString,
  MinorString,
  monthlyEquivalentMinor,
  occurrences,
  safeBigInt,
  todayIn,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import {
  closeIfCovered,
  derivedState,
  detectSuggestions,
  expectedFor,
  generateOccurrences,
  maintainHousehold,
  SERIES_COLUMNS,
  type SeriesRow,
  scheduleOf,
} from "../recurring-service.js";

const Day = z
  .number()
  .int()
  .refine((n) => n === -1 || (n >= 1 && n <= 31), "Day of month: 1 to 31, or -1 for the last day");

const SeriesInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(["bill", "subscription", "income", "installment"]).default("bill"),
  accountId: Uuid.nullable().default(null),
  merchantId: Uuid.nullable().default(null),
  categoryId: Uuid.nullable().default(null),
  payee: z.string().trim().max(200).default(""),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  amountMinor: MinorString,
  amountStrategy: z.enum(["fixed", "average", "last"]).default("fixed"),
  /** Left out: the household's setting for fixed or variable bills decides. */
  toleranceBp: z.number().int().min(0).max(10000).optional(),
  frequency: z.enum([
    "weekly",
    "biweekly",
    "semimonthly",
    "monthly",
    "quarterly",
    "semiannual",
    "annual",
    "interval",
  ]),
  dayOfMonth: Day.nullable().default(null),
  secondDayOfMonth: Day.nullable().default(null),
  weekday: z.number().int().min(0).max(6).nullable().default(null),
  monthOfYear: z.number().int().min(1).max(12).nullable().default(null),
  every: z.number().int().min(1).max(99).nullable().default(null),
  unit: z.enum(["weekly", "monthly", "yearly"]).nullable().default(null),
  anchorDate: IsoDateString.nullable().default(null),
  startsOn: IsoDateString.optional(),
  weekendAdjust: z.enum(["none", "before", "after"]).default("none"),
  endMode: z.enum(["never", "on_date", "after_count"]).default("never"),
  endOn: IsoDateString.nullable().default(null),
  endAfterCount: z.number().int().min(1).max(1200).nullable().default(null),
  daysEarly: z.number().int().min(0).max(30).default(2),
  daysLate: z.number().int().min(0).max(60).default(7),
  notifyDays: z.number().int().min(0).max(30).default(3),
  graceDays: z.number().int().min(0).max(30).default(3),
  autopay: z.boolean().default(false),
  paymentUrl: z.string().trim().max(300).default(""),
  trialEndsOn: IsoDateString.nullable().default(null),
  notes: z.string().trim().max(1000).default(""),
});

const COLS: Record<string, string> = {
  name: "name",
  kind: "kind",
  accountId: "account_id",
  merchantId: "merchant_id",
  categoryId: "category_id",
  payee: "payee",
  amountMinor: "amount_minor",
  amountStrategy: "amount_strategy",
  toleranceBp: "tolerance_bp",
  frequency: "frequency",
  dayOfMonth: "day_of_month",
  secondDayOfMonth: "second_day_of_month",
  weekday: "weekday",
  monthOfYear: "month_of_year",
  every: "every",
  unit: "unit",
  anchorDate: "anchor_date",
  weekendAdjust: "weekend_adjust",
  endMode: "end_mode",
  endOn: "end_on",
  endAfterCount: "end_after_count",
  daysEarly: "days_early",
  daysLate: "days_late",
  notifyDays: "notify_days",
  graceDays: "grace_days",
  autopay: "autopay",
  paymentUrl: "payment_url",
  trialEndsOn: "trial_ends_on",
  notes: "notes",
};
const SCHEDULE_FIELDS = [
  "frequency",
  "dayOfMonth",
  "secondDayOfMonth",
  "weekday",
  "monthOfYear",
  "every",
  "unit",
  "anchorDate",
  "weekendAdjust",
  "endMode",
  "endOn",
  "endAfterCount",
];

export async function recurringRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;
  const today = (who: { settings: { timezone: string } }) => todayIn(who.settings.timezone);

  async function loadSeries(householdId: string, viewerId: string, id: string): Promise<SeriesRow> {
    const { rows } = await pool.query<SeriesRow>(
      `SELECT ${SERIES_COLUMNS} FROM recurring_series
        WHERE id = $1 AND household_id = $2 AND ($3::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($3::uuid)))`,
      [id, householdId, viewerId],
    );
    const s = rows[0];
    if (!s) throw notFound("Not found");
    return s;
  }

  async function assertRefs(
    householdId: string,
    viewerId: string,
    i: { accountId?: string | null; merchantId?: string | null; categoryId?: string | null },
  ) {
    const check = async (table: string, id: string | null | undefined, label: string) => {
      if (!id) return;
      const r = await pool.query(
        `SELECT 1 FROM ${table} WHERE id = $1 AND household_id = $2${table === "accounts" ? " AND ($3::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($3::uuid)))" : ""}`,
        table === "accounts" ? [id, householdId, viewerId] : [id, householdId],
      );
      if (!r.rowCount) throw badRequest(`That ${label} does not exist`);
    };
    await check("accounts", i.accountId, "account");
    await check("merchants", i.merchantId, "merchant");
    await check("categories", i.categoryId, "category");
  }

  /** A schedule must be able to produce dates; say what is missing instead of silently doing nothing. */
  function assertSchedule(row: SeriesRow, timezone: string) {
    try {
      const from = todayIn(timezone);
      occurrences(scheduleOf(row), from, addDays(from, 800));
    } catch (e) {
      if (e instanceof RangeError) throw badRequest(`This schedule is incomplete: ${e.message}`);
      throw e;
    }
  }

  // ---------------------------------------------------------------- series
  app.get("/", async (request) => {
    const a = requireAuth(request);
    const q = z
      .object({ status: z.enum(["suggested", "active", "paused", "cancelled", "ended"]).optional() })
      .parse(request.query);
    const { rows } = await pool.query<
      SeriesRow & {
        next_due: string | null;
        last_paid: string | null;
        occ_count: number;
        autopay: boolean;
        payment_url: string;
        category_id: string | null;
        notes: string;
        trial_ends_on: string | null;
      }
    >(
      `SELECT ${SERIES_COLUMNS}, s.autopay, s.payment_url, s.category_id, s.notes, to_char(s.trial_ends_on,'YYYY-MM-DD') AS trial_ends_on,
              (SELECT to_char(min(o.due_on),'YYYY-MM-DD') FROM recurring_occurrences o WHERE o.series_id = s.id AND o.status = 'scheduled') AS next_due,
              (SELECT to_char(max(o.due_on),'YYYY-MM-DD') FROM recurring_occurrences o WHERE o.series_id = s.id AND o.status = 'paid') AS last_paid,
              s.occurrence_count AS occ_count
         FROM recurring_series s WHERE s.household_id = $1 ${q.status ? "AND s.status = $2" : ""}
          AND ($${q.status ? 3 : 2}::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($${q.status ? 3 : 2}::uuid)))
        ORDER BY CASE s.status WHEN 'suggested' THEN 0 WHEN 'active' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, lower(s.name)`,
      q.status ? [a.householdId, q.status, a.userId] : [a.householdId, a.userId],
    );
    return {
      series: rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        status: r.status,
        accountId: r.account_id,
        merchantId: r.merchant_id,
        categoryId: r.category_id,
        payee: r.payee,
        currency: r.currency,
        amountMinor: r.amount_minor,
        amountStrategy: r.amount_strategy,
        toleranceBp: r.tolerance_bp,
        frequency: r.frequency,
        dayOfMonth: r.day_of_month,
        secondDayOfMonth: r.second_day_of_month,
        weekday: r.weekday,
        monthOfYear: r.month_of_year,
        every: r.every,
        unit: r.unit,
        anchorDate: r.anchor_date,
        weekendAdjust: r.weekend_adjust,
        endMode: r.end_mode,
        endOn: r.end_on,
        endAfterCount: r.end_after_count,
        daysEarly: r.days_early,
        daysLate: r.days_late,
        notifyDays: r.notify_days,
        graceDays: r.grace_days,
        autopay: r.autopay,
        paymentUrl: r.payment_url,
        trialEndsOn: r.trial_ends_on,
        notes: r.notes,
        nextDue: r.next_due,
        lastPaid: r.last_paid,
        occurrenceCount: r.occ_count,
        monthlyEquivalentMinor: monthlyEquivalentMinor(BigInt(r.amount_minor), scheduleOf(r)).toString(),
      })),
    };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = SeriesInput.parse(request.body);
    const amount = safeBigInt(input.amountMinor);
    if (amount === null || amount <= 0n) throw badRequest("Enter an amount above zero");
    if (input.paymentUrl && !/^https?:\/\//i.test(input.paymentUrl))
      throw badRequest("The payment link must start with http:// or https://");
    if (input.endMode === "on_date" && !input.endOn) throw badRequest("Choose the end date");
    if (input.endMode === "after_count" && !input.endAfterCount) throw badRequest("Say how many payments");
    await assertRefs(a.householdId, a.userId, input);

    let currency = input.currency;
    if (!currency) {
      if (input.accountId) {
        const c = await pool.query<{ c: string }>("SELECT trim(currency) AS c FROM accounts WHERE id = $1", [
          input.accountId,
        ]);
        currency = c.rows[0]?.c;
      }
      currency ??= a.currency;
    }
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO recurring_series (household_id, name, kind, status, account_id, merchant_id, category_id, payee, currency,
          amount_minor, amount_strategy, tolerance_bp, frequency, day_of_month, second_day_of_month, weekday, month_of_year,
          every, unit, anchor_date, tracked_from, weekend_adjust, end_mode, end_on, end_after_count, days_early, days_late,
          notify_days, grace_days, autopay, payment_url, trial_ends_on, notes, manual)
       VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
               COALESCE($20::date, $34::date - $21::int),$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,true)
       RETURNING id`,
      [
        a.householdId,
        input.name,
        input.kind,
        input.accountId,
        input.merchantId,
        input.categoryId,
        input.payee || input.name,
        currency,
        input.amountMinor,
        input.amountStrategy,
        input.toleranceBp ??
          (input.amountStrategy === "fixed"
            ? a.settings.fixedBillToleranceBp
            : a.settings.variableBillToleranceBp),
        input.frequency,
        input.dayOfMonth,
        input.secondDayOfMonth,
        input.weekday,
        input.monthOfYear,
        input.every,
        input.unit,
        input.anchorDate,
        input.startsOn ?? null,
        input.daysLate,
        input.weekendAdjust,
        input.endMode,
        input.endOn,
        input.endAfterCount,
        input.daysEarly,
        input.daysLate,
        input.notifyDays,
        input.graceDays,
        input.autopay,
        input.paymentUrl,
        input.trialEndsOn,
        input.notes,
        todayIn(a.settings.timezone),
      ],
    );
    const id = rows[0]?.id as string;
    const s = await loadSeries(a.householdId, a.userId, id);
    try {
      assertSchedule(s, a.settings.timezone);
    } catch (e) {
      await pool.query("DELETE FROM recurring_series WHERE id = $1", [id]);
      throw e;
    }
    await generateOccurrences(pool, s, today(a));
    await maintainHousehold(pool, a.householdId, today(a));
    await audit(pool, request, "recurring.create", "recurring", id);
    return reply.status(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const patch = SeriesInput.partial().parse(request.body);
    await loadSeries(a.householdId, a.userId, id);
    await assertRefs(a.householdId, a.userId, patch);
    if (patch.paymentUrl && !/^https?:\/\//i.test(patch.paymentUrl))
      throw badRequest("The payment link must start with http:// or https://");
    if (patch.amountMinor !== undefined && (safeBigInt(patch.amountMinor) ?? 0n) <= 0n)
      throw badRequest("Enter an amount above zero");
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [k, v] of Object.entries(patch)) {
      const col = COLS[k];
      if (!col || v === undefined) continue;
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    }
    if (sets.length > 0) {
      params.push(id);
      await pool.query(`UPDATE recurring_series SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
    }
    const s = await loadSeries(a.householdId, a.userId, id);
    const reshaped = Object.keys(patch).some((k) => SCHEDULE_FIELDS.includes(k));
    if (reshaped) {
      assertSchedule(s, a.settings.timezone);
      // future due dates are re-derived; anything already paid or touched stays as it was
      await pool.query(
        `DELETE FROM recurring_occurrences o WHERE o.series_id = $1 AND o.status = 'scheduled' AND o.due_on >= $2
            AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id)`,
        [id, today(a)],
      );
      await generateOccurrences(pool, s, today(a));
    }
    await audit(pool, request, "recurring.update", "recurring", id, { fields: Object.keys(patch) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const res = await pool.query("DELETE FROM recurring_series WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!res.rowCount) throw notFound("Not found");
    await audit(pool, request, "recurring.delete", "recurring", id);
    return { ok: true };
  });

  const STATE_CHANGES: Record<string, { from: string[]; to: string }> = {
    pause: { from: ["active"], to: "paused" },
    resume: { from: ["paused"], to: "active" },
    cancel: { from: ["active", "paused"], to: "cancelled" },
    accept: { from: ["suggested"], to: "active" },
  };
  app.post<{ Params: { id: string; action: string } }>("/:id/:action", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const action = request.params.action;
    if (action === "dismiss") {
      const res = await pool.query(
        "DELETE FROM recurring_series WHERE id = $1 AND household_id = $2 AND status = 'suggested'",
        [id, a.householdId],
      );
      if (!res.rowCount) throw notFound("Not found");
      return { ok: true };
    }
    const t = STATE_CHANGES[action];
    if (!t) throw notFound("Unknown action");
    const s = await loadSeries(a.householdId, a.userId, id);
    if (!t.from.includes(s.status)) throw conflict(`This is ${s.status}, so it cannot be ${action}ed`);
    await pool.query(
      "UPDATE recurring_series SET status = $2, cancelled_on = CASE WHEN $2 = 'cancelled' THEN $3::date ELSE cancelled_on END WHERE id = $1",
      [id, t.to, todayIn(a.settings.timezone)],
    );
    if (t.to === "cancelled") {
      await pool.query(
        `DELETE FROM recurring_occurrences o WHERE o.series_id = $1 AND o.status = 'scheduled'
            AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id)`,
        [id],
      );
    } else {
      s.status = t.to;
      await generateOccurrences(pool, s, today(a));
      await maintainHousehold(pool, a.householdId, today(a));
    }
    await audit(pool, request, `recurring.${action}`, "recurring", id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- bills feed and summary
  app.get("/bills", async (request) => {
    const a = requireAuth(request);
    const q = z
      .object({
        from: IsoDateString.optional(),
        to: IsoDateString.optional(),
      })
      .parse(request.query);
    const t = today(a);
    const from = q.from ?? addDays(t, -45);
    const to = q.to ?? addDays(t, 45);
    const { rows } = await pool.query<{
      id: string;
      series_id: string;
      name: string;
      kind: string;
      currency: string;
      due_on: string;
      original_due_on: string;
      status: string;
      snoozed_until: string | null;
      expected_minor: string | null;
      amount_minor: string;
      amount_strategy: string;
      autopay: boolean;
      payment_url: string;
      grace_days: number;
      notify_days: number;
      paid_minor: string;
      suggested_alloc: string | null;
      suggested_tx: string | null;
      account_id: string | null;
    }>(
      `SELECT o.id, o.series_id, s.name, s.kind, trim(s.currency) AS currency, to_char(o.due_on,'YYYY-MM-DD') AS due_on,
              to_char(o.original_due_on,'YYYY-MM-DD') AS original_due_on, o.status,
              to_char(o.snoozed_until,'YYYY-MM-DD') AS snoozed_until, o.expected_minor::text,
              s.amount_minor::text, s.amount_strategy, s.autopay, s.payment_url, s.grace_days, s.notify_days, s.account_id,
              COALESCE((SELECT sum(allocated_minor) FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state = 'confirmed'),0)::text AS paid_minor,
              (SELECT x.id::text FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state = 'suggested' LIMIT 1) AS suggested_alloc,
              (SELECT x.transaction_id::text FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state = 'suggested' LIMIT 1) AS suggested_tx
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.household_id = $1 AND s.status IN ('active','paused','ended','cancelled') AND o.due_on BETWEEN $2 AND $3
          AND ($4::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($4::uuid)))
        ORDER BY o.due_on, lower(s.name)`,
      [a.householdId, from, to, a.userId],
    );
    const items = rows.map((r) => ({
      id: r.id,
      seriesId: r.series_id,
      name: r.name,
      kind: r.kind,
      currency: r.currency,
      dueOn: r.due_on,
      originalDueOn: r.original_due_on,
      state: derivedState(r.status, r.due_on, r.snoozed_until, r.grace_days, r.notify_days, t),
      snoozedUntil: r.snoozed_until,
      expectedMinor: r.expected_minor ?? r.amount_minor,
      paidMinor: r.paid_minor,
      autopay: r.autopay,
      paymentUrl: r.payment_url,
      accountId: r.account_id,
      suggestion: r.suggested_alloc
        ? { allocationId: r.suggested_alloc, transactionId: r.suggested_tx }
        : null,
    }));
    return { from, to, today: t, items };
  });

  app.get("/summary", async (request) => {
    const a = requireAuth(request);
    const t = today(a);
    const feed = await pool.query<{
      due_on: string;
      status: string;
      snoozed_until: string | null;
      grace_days: number;
      notify_days: number;
      kind: string;
      expected: string;
      currency: string;
    }>(
      `SELECT to_char(o.due_on,'YYYY-MM-DD') AS due_on, o.status, to_char(o.snoozed_until,'YYYY-MM-DD') AS snoozed_until,
              s.grace_days, s.notify_days, s.kind, COALESCE(o.expected_minor, s.amount_minor)::text AS expected, trim(s.currency) AS currency
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.household_id = $1 AND s.status = 'active' AND o.status = 'scheduled' AND o.due_on <= $2::date + 30
          AND ($3::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($3::uuid)))`,
      [a.householdId, t, a.userId],
    );
    let overdue = 0;
    let overdueMinor = 0n;
    let dueSoon = 0;
    let dueSoonMinor = 0n;
    for (const r of feed.rows) {
      if (r.kind === "income" || r.currency !== a.currency) continue;
      const st = derivedState(r.status, r.due_on, r.snoozed_until, r.grace_days, r.notify_days, t);
      if (st === "overdue") {
        overdue++;
        overdueMinor += BigInt(r.expected);
      } else if (r.due_on <= addDays(t, 7)) {
        dueSoon++;
        dueSoonMinor += BigInt(r.expected);
      }
    }
    const active = await pool.query<SeriesRow>(
      `SELECT ${SERIES_COLUMNS} FROM recurring_series
        WHERE household_id = $1 AND status = 'active' AND kind IN ('bill','subscription','installment')
          AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))`,
      [a.householdId, a.userId],
    );
    let monthly = 0n;
    for (const s of active.rows.filter((x) => x.currency === a.currency))
      monthly += monthlyEquivalentMinor(BigInt(s.amount_minor), scheduleOf(s));
    const sug = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM recurring_series
        WHERE household_id = $1 AND status = 'suggested' AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))`,
      [a.householdId, a.userId],
    );
    const sugAlloc = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM recurring_allocations x
         JOIN transactions t ON t.id = x.transaction_id
        WHERE x.household_id = $1 AND x.state = 'suggested' AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))`,
      [a.householdId, a.userId],
    );
    return {
      currency: a.currency,
      overdueCount: overdue,
      overdueMinor: overdueMinor.toString(),
      dueSoonCount: dueSoon,
      dueSoonMinor: dueSoonMinor.toString(),
      monthlyCommitmentMinor: monthly.toString(),
      suggestedSeries: Number(sug.rows[0]?.n ?? 0),
      suggestedMatches: Number(sugAlloc.rows[0]?.n ?? 0),
    };
  });

  app.post("/run", async (request) => {
    const a = requireWriter(request);
    return maintainHousehold(pool, a.householdId, today(a));
  });

  app.post("/detect", async (request) => {
    const a = requireWriter(request);
    const added = await detectSuggestions(pool, a.householdId, today(a));
    await audit(pool, request, "recurring.detect", "recurring", "", { added });
    return { added };
  });

  app.get<{ Params: { id: string } }>("/:id/history", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    await loadSeries(a.householdId, a.userId, id);
    const [occ, prices] = await Promise.all([
      pool.query(
        `SELECT o.id, to_char(o.due_on,'YYYY-MM-DD') AS "dueOn", o.status,
                COALESCE((SELECT sum(allocated_minor) FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state='confirmed'),0)::text AS "paidMinor"
           FROM recurring_occurrences o WHERE o.series_id = $1 ORDER BY o.due_on DESC LIMIT 60`,
        [id],
      ),
      pool.query(
        `SELECT to_char(effective_on,'YYYY-MM-DD') AS "effectiveOn", previous_minor::text AS "previousMinor", new_minor::text AS "newMinor"
           FROM recurring_price_changes WHERE series_id = $1 ORDER BY effective_on DESC LIMIT 20`,
        [id],
      ),
    ]);
    return { occurrences: occ.rows, priceChanges: prices.rows };
  });

  // ---------------------------------------------------------------- occurrences
  async function loadOcc(householdId: string, viewerId: string, id: string) {
    const { rows } = await pool.query<{
      id: string;
      series_id: string;
      status: string;
      due_on: string;
      expected_minor: string | null;
    }>(
      `SELECT o.id, o.series_id, o.status, to_char(o.due_on,'YYYY-MM-DD') AS due_on, o.expected_minor::text
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.id = $1 AND o.household_id = $2 AND ($3::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($3::uuid)))`,
      [id, householdId, viewerId],
    );
    const o = rows[0];
    if (!o) throw notFound("Not found");
    return o;
  }

  app.post<{ Params: { id: string } }>("/occurrences/:id/pay", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const body = z
      .object({
        transactionId: Uuid.optional(),
        amountMinor: MinorString.optional(),
        paidOn: IsoDateString.optional(),
      })
      .parse(request.body ?? {});
    const o = await loadOcc(a.householdId, a.userId, id);
    if (o.status === "paid") throw conflict("Already paid");
    const s = await loadSeries(a.householdId, a.userId, o.series_id);
    const expected = await expectedFor(pool, s, o.expected_minor);
    let amount = body.amountMinor ? (safeBigInt(body.amountMinor) ?? 0n) : expected;
    let paidOn = body.paidOn ?? today(a);
    if (amount <= 0n) throw badRequest("Enter an amount above zero");

    await withTransaction(pool, async (db) => {
      await db.query("DELETE FROM recurring_allocations WHERE occurrence_id = $1 AND state = 'suggested'", [
        id,
      ]);
      if (body.transactionId) {
        const t = await db.query<{ amount_minor: string; posted_on: string }>(
          `SELECT amount_minor::text, to_char(posted_on,'YYYY-MM-DD') AS posted_on FROM transactions
            WHERE id = $1 AND household_id = $2 AND ($3::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($3::uuid)))`,
          [body.transactionId, a.householdId, a.userId],
        );
        const tx = t.rows[0];
        if (!tx) throw badRequest("That transaction does not exist");
        const v = BigInt(tx.amount_minor);
        amount = body.amountMinor ? amount : v < 0n ? -v : v;
        paidOn = tx.posted_on;
      }
      try {
        await db.query(
          `INSERT INTO recurring_allocations (household_id, occurrence_id, transaction_id, allocated_minor, state, source, paid_on)
           VALUES ($1,$2,$3,$4,'confirmed','user',$5)`,
          [a.householdId, id, body.transactionId ?? null, amount.toString(), paidOn],
        );
      } catch (err) {
        if ((err as { code?: string }).code === "23505")
          throw conflict("That transaction already pays another due date");
        throw err;
      }
      // a person saying "this was paid" closes it, even if the amount differs from what was expected
      await db.query(
        "UPDATE recurring_occurrences SET status='paid', expected_minor=$2, closed_at=now(), closed_source='user' WHERE id=$1",
        [id, expected.toString()],
      );
      await db.query("UPDATE recurring_series SET occurrence_count = occurrence_count + 1 WHERE id = $1", [
        s.id,
      ]);
    });
    await audit(pool, request, "recurring.pay", "recurring", o.series_id, { occurrence: id });
    return { ok: true };
  });

  const CLOSE: Record<string, "skipped" | "missed"> = { skip: "skipped", miss: "missed" };
  app.post<{ Params: { id: string; action: string } }>("/occurrences/:id/:action", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const action = request.params.action;
    const o = await loadOcc(a.householdId, a.userId, id);
    const s = await loadSeries(a.householdId, a.userId, o.series_id);
    if (action === "skip" || action === "miss") {
      if (o.status !== "scheduled") throw conflict("Only an open due date can be closed");
      const expected = await expectedFor(pool, s, o.expected_minor);
      await pool.query(
        "UPDATE recurring_occurrences SET status=$2, expected_minor=$3, closed_at=now(), closed_source='user' WHERE id=$1",
        [id, CLOSE[action], expected.toString()],
      );
    } else if (action === "reopen") {
      if (o.status === "scheduled") throw conflict("Already open");
      await withTransaction(pool, async (db) => {
        await db.query("DELETE FROM recurring_allocations WHERE occurrence_id = $1", [id]);
        await db.query(
          "UPDATE recurring_occurrences SET status='scheduled', expected_minor=NULL, closed_at=NULL, closed_source=NULL WHERE id=$1",
          [id],
        );
        if (o.status === "paid")
          await db.query(
            "UPDATE recurring_series SET occurrence_count = GREATEST(0, occurrence_count - 1) WHERE id = $1",
            [s.id],
          );
      });
    } else if (action === "snooze") {
      const body = z.object({ until: IsoDateString }).parse(request.body);
      if (o.status !== "scheduled") throw conflict("Only an open due date can be snoozed");
      if (body.until < o.due_on) throw badRequest("Snooze to a date after the due date");
      await pool.query("UPDATE recurring_occurrences SET snoozed_until = $2 WHERE id = $1", [id, body.until]);
    } else {
      throw notFound("Unknown action");
    }
    await audit(pool, request, `recurring.${action}`, "recurring", s.id, { occurrence: id });
    return { ok: true };
  });

  app.post<{ Params: { id: string; action: string } }>("/allocations/:id/:action", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const action = request.params.action;
    const { rows } = await pool.query<{
      occurrence_id: string;
      transaction_id: string | null;
      series_id: string;
    }>(
      `SELECT x.occurrence_id, x.transaction_id, o.series_id FROM recurring_allocations x
         JOIN recurring_occurrences o ON o.id = x.occurrence_id
        WHERE x.id = $1 AND x.household_id = $2 AND x.state = 'suggested'`,
      [id, a.householdId],
    );
    const al = rows[0];
    if (!al) throw notFound("That suggestion is no longer open");
    if (action === "confirm") {
      await pool.query(
        "UPDATE recurring_allocations SET state = 'confirmed', source = 'user' WHERE id = $1",
        [id],
      );
      const s = await loadSeries(a.householdId, a.userId, al.series_id);
      await closeIfCovered(pool, al.occurrence_id, s, "user");
    } else if (action === "reject") {
      await withTransaction(pool, async (db) => {
        if (al.transaction_id) {
          await db.query(
            "INSERT INTO recurring_rejections (series_id, transaction_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
            [al.series_id, al.transaction_id],
          );
        }
        await db.query("DELETE FROM recurring_allocations WHERE id = $1", [id]);
      });
    } else {
      throw notFound("Unknown action");
    }
    return { ok: true };
  });
}
