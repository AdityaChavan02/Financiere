/**
 * Notifications, reminders and global search.
 *
 * The notification feed is derived on every request from the data itself (bills, trials, documents, goals,
 * proposed changes, reminders), so it can never drift from the truth. Only what a person did with an item is
 * stored (`notification_state`). Everything is filtered with `acct_visible`, so a private account never leaks
 * into someone else's bell or search box.
 */
import {
  cleanPayee,
  formatMoney,
  type IsoDate,
  IsoDateString,
  money,
  nextRepeatDate,
  potStatus,
  statutoryReminders,
  todayIn,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { type AuthContext, requireAuth, requireWriter } from "../app.js";
import { dueItems } from "../due-service.js";
import { badRequest, notFound } from "../errors.js";
import { visiblePersonIds } from "../people-access.js";

type Severity = "urgent" | "soon" | "info";

interface FeedItem {
  key: string;
  kind:
    | "bill"
    | "trial"
    | "document"
    | "person"
    | "goal"
    | "proposal"
    | "reminder"
    | "policy"
    | "pending"
    | "holding"
    | "fund"
    | "review";
  severity: Severity;
  title: string;
  body: string;
  link: string;
  dueOn: string | null;
  amountMinor: string | null;
  currency: string | null;
}

const RANK: Record<Severity, number> = { urgent: 0, soon: 1, info: 2 };

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** "Due today", "Due in 3 days", "Overdue by 2 days" for a whole-day difference (negative = past). */
function when(days: number, past = "Overdue by", now = "Due today", future = "Due in"): string {
  if (days < 0) return `${past} ${plural(-days, "day")}`;
  if (days === 0) return now;
  return `${future} ${plural(days, "day")}`;
}

const StateBody = z.object({
  key: z.string().min(1).max(200),
  state: z.enum(["read", "unread", "dismissed", "snoozed"]),
  days: z.number().int().min(1).max(30).optional(),
});

const ReminderInput = z.object({
  title: z.string().trim().min(1).max(140),
  note: z.string().trim().max(500).default(""),
  dueOn: IsoDateString,
  repeat: z.enum(["none", "weekly", "monthly", "yearly"]).default("none"),
  /** true = everyone in the household sees it; false = only you */
  shared: z.boolean().default(false),
});

function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** "4,500" / "4500.50" -> minor units assuming two decimals; null when it is not a plain number. */
function asMinor(q: string): string | null {
  const t = q.replace(/[,\s]/g, "");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  const [whole = "0", frac = ""] = t.split(".");
  return (BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0") || "0")).toString();
}

export async function notificationRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  async function feed(a: AuthContext, today: string): Promise<FeedItem[]> {
    const householdId = a.householdId;
    const userId = a.userId;
    const dayMs = 86_400_000;
    const diff = (iso: string) =>
      Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / dayMs);

    const visible = await visiblePersonIds(pool, a);
    // how far ahead and back alerts look, from the household's settings (validated integers)
    const ahead = a.settings.alertLookaheadDays;
    const aheadShort = a.settings.alertShortLookaheadDays;
    const back = a.settings.alertPastDays;
    const soon = a.settings.alertSoonDays;
    const severityFor = (days: number): Severity => (days < 0 ? "urgent" : days <= soon ? "soon" : "info");
    const [bills, trials, docs, people, goals, proposals, reminders, policies, pending, holdings] =
      await Promise.all([
        // the one definition of due, overdue and looks-paid, shared with the home screen and the insights
        dueItems(pool, { householdId, userId }, today, 90),
        pool.query<{ id: string; name: string; day: string }>(
          `SELECT s.id, s.name, to_char(s.trial_ends_on,'YYYY-MM-DD') AS day
           FROM recurring_series s
          WHERE s.household_id = $1 AND s.status = 'active'
            AND s.trial_ends_on BETWEEN $3::date AND $3::date + ${aheadShort}
            AND ($2::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($2::uuid)))`,
          [householdId, userId, today],
        ),
        (async () => {
          return pool.query<{ id: string; title: string; day: string }>(
            `SELECT d.id, d.title, to_char(d.expiry_on,'YYYY-MM-DD') AS day
             FROM documents d
            WHERE d.household_id = $1 AND d.expiry_on IS NOT NULL
              AND d.expiry_on BETWEEN $3::date - ${back} AND $3::date + ${ahead}
              AND ($2::uuid IS NULL OR d.account_id IS NULL OR d.account_id IN (SELECT visible_accounts($2::uuid)))
              AND ($4::uuid[] IS NULL OR d.person_id IS NULL OR d.person_id = ANY($4::uuid[]))
            ORDER BY d.expiry_on LIMIT 20`,
            [householdId, userId, today, visible === "all" ? null : visible],
          );
        })(),
        (async () => {
          return pool.query<{ id: string; name: string; what: string; day: string }>(
            `SELECT p.id, p.name, x.what, to_char(x.day,'YYYY-MM-DD') AS day
             FROM people p
             CROSS JOIN LATERAL (VALUES ('passport', p.passport_expiry), ('licence', p.licence_expiry)) AS x(what, day)
            WHERE p.household_id = $1 AND p.active AND x.day BETWEEN $2::date - ${back} AND $2::date + ${ahead * 2}
              AND ($3::uuid[] IS NULL OR p.id = ANY($3::uuid[]))
            ORDER BY x.day LIMIT 20`,
            [householdId, today, visible === "all" ? null : visible],
          );
        })(),
        pool.query<{ id: string; name: string; day: string; currency: string; target_minor: string }>(
          `SELECT g.id, g.name, to_char(g.target_date,'YYYY-MM-DD') AS day, trim(g.currency) AS currency,
                g.target_minor::text
           FROM goals g
          WHERE g.household_id = $1 AND g.state = 'active' AND g.target_date IS NOT NULL
            AND g.target_date BETWEEN $3::date - ${back} AND $3::date + ${ahead}
            AND NOT EXISTS (SELECT 1 FROM goal_accounts ga
                             WHERE ga.goal_id = g.id AND NOT ($2::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($2::uuid))))`,
          [householdId, userId, today],
        ),
        pool.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM action_runs
          WHERE household_id = $1 AND user_id = $2 AND status = 'proposed'`,
          [householdId, userId],
        ),
        pool.query<{ id: string; title: string; note: string; due_on: string }>(
          `SELECT id, title, note, to_char(due_on,'YYYY-MM-DD') AS due_on FROM reminders
          WHERE household_id = $1 AND done_at IS NULL AND due_on <= $3::date + 1
            AND (user_id IS NULL OR user_id = $2 OR created_by = $2)
          ORDER BY due_on LIMIT 40`,
          [householdId, userId, today],
        ),
        pool.query<{
          id: string;
          name: string;
          due: string | null;
          ends: string | null;
          premium: string | null;
          currency: string;
        }>(
          `SELECT id, name, to_char(next_due_on,'YYYY-MM-DD') AS due, to_char(ends_on,'YYYY-MM-DD') AS ends,
                premium_minor::text AS premium, trim(currency) AS currency
           FROM policies
          WHERE household_id = $1 AND status = 'active'
            AND ((next_due_on BETWEEN $2::date - ${back} AND $2::date + ${ahead})
                 OR (ends_on BETWEEN $2::date AND $2::date + ${ahead * 2}))`,
          [householdId, today],
        ),
        pool.query<{
          id: string;
          who: string;
          direction: string;
          due: string;
          outstanding: string;
          currency: string;
        }>(
          `SELECT i.id, i.counterparty AS who, i.direction, to_char(i.due_on,'YYYY-MM-DD') AS due,
                (i.amount_minor - COALESCE((SELECT sum(amount_minor) FROM pending_settlements s WHERE s.item_id = i.id), 0))::text AS outstanding,
                trim(i.currency) AS currency
           FROM pending_items i
          WHERE i.household_id = $1 AND i.status = 'open' AND i.due_on IS NOT NULL AND i.due_on <= $2::date + ${aheadShort}
          ORDER BY i.due_on LIMIT 20`,
          [householdId, today],
        ),
        pool.query<{ id: string; name: string; on: string }>(
          `SELECT id, name, to_char(matures_on,'YYYY-MM-DD') AS "on" FROM holdings
          WHERE household_id = $1 AND status IN ('held','pledged') AND matures_on BETWEEN $2::date - ${back} AND $2::date + ${ahead}`,
          [householdId, today],
        ),
      ]);

    const items: FeedItem[] = [];
    const billRows = bills.filter((r) => r.kind !== "income" && diff(r.dueOn) <= r.notifyDays).slice(0, 40);
    for (const r of billRows) {
      const d = diff(r.dueOn);
      // a likely payment was found: say so, instead of calling the bill overdue
      const found = r.looksPaidMinor !== null;
      items.push({
        key: `bill:${r.id}:${found ? "confirm" : d < 0 ? "overdue" : "due"}`,
        kind: "bill",
        severity: found ? "soon" : severityFor(d),
        title: found ? `${r.name}: confirm payment` : r.name,
        body: found ? "A payment that looks like this was found. Confirm it to close the bill." : when(d),
        link: "/bills",
        dueOn: r.dueOn,
        amountMinor: found ? (r.looksPaidMinor as string) : r.amountMinor,
        currency: r.currency,
      });
    }
    for (const r of trials.rows) {
      const d = diff(r.day);
      items.push({
        key: `trial:${r.id}:${r.day}`,
        kind: "trial",
        severity: d <= soon ? "soon" : "info",
        title: `${r.name} free trial`,
        body: when(d, "Ended", "Ends today", "Ends in"),
        link: "/bills",
        dueOn: r.day,
        amountMinor: null,
        currency: null,
      });
    }
    for (const r of docs.rows) {
      const d = diff(r.day);
      items.push({
        key: `doc:${r.id}:${r.day}`,
        kind: "document",
        severity: d < 0 ? "urgent" : d <= soon ? "soon" : "info",
        title: r.title,
        body: when(d, "Expired", "Expires today", "Expires in"),
        link: "/documents",
        dueOn: r.day,
        amountMinor: null,
        currency: null,
      });
    }
    for (const r of people.rows) {
      const d = diff(r.day);
      items.push({
        key: `person:${r.id}:${r.what}:${r.day}`,
        kind: "person",
        severity: d < 0 ? "urgent" : d <= soon ? "soon" : "info",
        title: `${r.name}: ${r.what}`,
        body: when(d, "Expired", "Expires today", "Expires in"),
        link: `/people/${r.id}`,
        dueOn: r.day,
        amountMinor: null,
        currency: null,
      });
    }
    for (const r of goals.rows) {
      const d = diff(r.day);
      items.push({
        key: `goal:${r.id}:${r.day}`,
        kind: "goal",
        severity: d < 0 ? "soon" : "info",
        title: r.name,
        body: when(d, "Target date passed", "Target date is today", "Target date in"),
        link: "/goals",
        dueOn: r.day,
        amountMinor: r.target_minor,
        currency: r.currency,
      });
    }
    for (const r of policies.rows) {
      // a premium that is a bill is alerted as a bill once it is near; the policy alert covers the weeks before, so
      // one payment never shows twice
      const premiumTitle = `${r.name} premium`;
      const alreadyBill = (due: string) =>
        items.some((i) => i.kind === "bill" && i.title === premiumTitle && i.dueOn === due);
      if (r.due && !alreadyBill(r.due)) {
        const d = diff(r.due);
        if (d <= ahead)
          items.push({
            key: `policy:${r.id}:due:${r.due}`,
            kind: "policy",
            severity: d < 0 ? "urgent" : d <= soon ? "soon" : "info",
            title: `${r.name} premium`,
            body: when(d),
            link: "/policies",
            dueOn: r.due,
            amountMinor: r.premium,
            currency: r.premium ? r.currency : null,
          });
      }
      if (r.ends) {
        const d = diff(r.ends);
        items.push({
          key: `policy:${r.id}:end:${r.ends}`,
          kind: "policy",
          severity: d <= soon ? "soon" : "info",
          title: `${r.name} cover`,
          body: when(d, "Ended", "Ends today", "Ends in"),
          link: "/policies",
          dueOn: r.ends,
          amountMinor: null,
          currency: null,
        });
      }
    }
    for (const r of pending.rows) {
      const d = diff(r.due);
      items.push({
        key: `pending:${r.id}:${r.due}`,
        kind: "pending",
        severity: severityFor(d),
        title: r.direction === "receivable" ? `${r.who} owes you` : `You owe ${r.who}`,
        body: when(d),
        link: "/bills?tab=pending",
        dueOn: r.due,
        amountMinor: r.outstanding,
        currency: r.currency,
      });
    }
    for (const r of holdings.rows) {
      const d = diff(r.on);
      items.push({
        key: `holding:${r.id}:${r.on}`,
        kind: "holding",
        severity: d <= soon ? "soon" : "info",
        title: `${r.name} matures`,
        body: when(d, "Matured", "Matures today", "Matures in"),
        link: "/holdings",
        dueOn: r.on,
        amountMinor: null,
        currency: null,
      });
    }
    // sinking funds that are behind pace: what each still needs a month, against what has been going in
    const funds = await pool.query<{
      id: string;
      name: string;
      target: string;
      saved: string;
      added: string;
      target_on: string;
      currency: string;
    }>(
      `SELECT f.id, f.name, f.target_minor::text AS target, to_char(f.target_on,'YYYY-MM-DD') AS target_on, trim(f.currency) AS currency,
              COALESCE((SELECT sum(amount_minor) FROM sinking_contributions c WHERE c.fund_id = f.id), 0)::text AS saved,
              COALESCE((SELECT sum(amount_minor) FROM sinking_contributions c
                         WHERE c.fund_id = f.id AND c.on_date > $2::date - $3::int), 0)::text AS added
         FROM sinking_funds f WHERE f.household_id = $1 AND f.status = 'active' AND f.target_on IS NOT NULL`,
      [householdId, today, a.settings.goalPaceDays],
    );
    for (const f of funds.rows) {
      const st = potStatus(
        {
          targetMinor: BigInt(f.target),
          savedMinor: BigInt(f.saved),
          targetDate: f.target_on,
          // the pace is read over the household's own window, as a quarter's worth so the pot maths stays one rule
          addedLast90Minor: (BigInt(f.added) * 90n) / BigInt(a.settings.goalPaceDays),
        },
        today,
      );
      if (st.state !== "behind" && st.state !== "overdue") continue;
      items.push({
        key: `fund:${f.id}:${st.state}:${today.slice(0, 7)}`,
        kind: "fund",
        severity: st.state === "overdue" ? "urgent" : "soon",
        title: st.state === "overdue" ? `${f.name} has passed its date` : `${f.name} is behind pace`,
        body:
          st.state === "overdue"
            ? "Part of it is still to be saved."
            : `It needs ${formatMoney(money(st.neededPerMonthMinor ?? 0n, f.currency))} a month to be ready on time; about ${formatMoney(money(st.pacePerMonthMinor, f.currency))} has been going in.`,
        link: "/plan?tab=funds",
        dueOn: f.target_on,
        amountMinor: st.remainingMinor.toString(),
        currency: f.currency,
      });
    }

    // things the app matched or flagged that wait for a person's yes
    const reviews = await pool.query<{ refunds: string; dupes: string }>(
      `SELECT (SELECT count(*) FROM refund_links l JOIN transactions t ON t.id = l.refund_tx_id
                WHERE l.household_id = $1 AND l.state = 'suggested' AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))))::text AS refunds,
              (SELECT count(*) FROM import_duplicates d JOIN transactions t ON t.id = d.new_tx_id
                WHERE d.household_id = $1 AND d.state = 'open' AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))))::text AS dupes`,
      [householdId, userId],
    );
    const nRefunds = Number(reviews.rows[0]?.refunds ?? 0);
    const nDupes = Number(reviews.rows[0]?.dupes ?? 0);
    if (nRefunds > 0)
      items.push({
        key: `review:refunds:${nRefunds}`,
        kind: "review",
        severity: "info",
        title: `${plural(nRefunds, "credit")} may be refunds`,
        body: "Confirm the match and each refund counts against the purchase it undoes.",
        link: "/transactions?review=refunds",
        dueOn: null,
        amountMinor: null,
        currency: null,
      });
    if (nDupes > 0)
      items.push({
        key: `review:duplicates:${nDupes}`,
        kind: "review",
        severity: "soon",
        title: `${plural(nDupes, "imported row")} may already be in your records`,
        body: "Keep both, or remove the new copy.",
        link: "/import?review=duplicates",
        dueOn: null,
        amountMinor: null,
        currency: null,
      });

    const waiting = Number(proposals.rows[0]?.n ?? 0);
    if (waiting > 0) {
      items.push({
        key: `proposals:${waiting}`,
        kind: "proposal",
        severity: "soon",
        title: `${plural(waiting, "change")} waiting for your yes`,
        body: "The assistant proposed these. Nothing happens until you confirm.",
        link: "/settings#assistant",
        dueOn: null,
        amountMinor: null,
        currency: null,
      });
    }
    for (const r of reminders.rows) {
      const d = diff(r.due_on);
      items.push({
        key: `reminder:${r.id}:${r.due_on}`,
        kind: "reminder",
        severity: severityFor(d),
        title: r.title,
        body: r.note || when(d, "Was due", "Today", "Tomorrow"),
        link: "#reminders",
        dueOn: r.due_on,
        amountMinor: null,
        currency: null,
      });
    }
    // general Indian tax and GST dates; a rules table awaiting a CA's review (statutoryCalendar.ts), never advice
    if (a.settings.statutoryReminders) {
      const audiences = new Set(a.settings.statutoryAudiences);
      const hasBooks = await pool.query("SELECT 1 FROM businesses WHERE household_id = $1 LIMIT 1", [
        householdId,
      ]);
      if (hasBooks.rowCount) audiences.add("business");
      for (const r of statutoryReminders(today as IsoDate, [...audiences], ahead, Math.min(back, 7))) {
        const d = diff(r.dueOn);
        items.push({
          key: `statutory:${r.key}`,
          kind: "review",
          // a date that has just passed is information, not an alarm
          severity: d < 0 ? "info" : severityFor(d),
          title: r.title,
          body: `${when(d, "Was due", "Due today", "Due in")}. ${r.wording} A general reminder: confirm the date for you with your accountant.`,
          link: "/settings",
          dueOn: r.dueOn,
          amountMinor: null,
          currency: null,
        });
      }
    }
    return items.sort(
      (a, b) => RANK[a.severity] - RANK[b.severity] || (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999"),
    );
  }

  app.get("/api/notifications", async (request) => {
    const a = requireAuth(request);
    const today = todayIn(a.settings.timezone);
    const all = await feed(a, today);
    const { rows: states } = await pool.query<{ key: string; state: string; until: string | null }>(
      `SELECT key, state, until::text FROM notification_state WHERE user_id = $1`,
      [a.userId],
    );
    const byKey = new Map(states.map((s) => [s.key, s]));
    const now = Date.now();
    const items = all
      .map((i) => ({ item: i, st: byKey.get(i.key) }))
      .filter(({ st }) => {
        if (!st) return true;
        if (st.state === "dismissed") return false;
        if (st.state === "snoozed") return st.until !== null && Date.parse(st.until) <= now;
        return true;
      })
      .map(({ item, st }) => ({ ...item, read: st?.state === "read" }));
    return { items, unread: items.filter((i) => !i.read).length };
  });

  app.post("/api/notifications/state", async (request) => {
    const a = requireAuth(request);
    const body = StateBody.parse(request.body);
    if (body.state === "unread") {
      await pool.query(`DELETE FROM notification_state WHERE user_id = $1 AND key = $2`, [
        a.userId,
        body.key,
      ]);
      return { ok: true };
    }
    if (body.state === "snoozed" && !body.days) throw badRequest("Say how many days to snooze for");
    await pool.query(
      `INSERT INTO notification_state (user_id, key, state, until)
       VALUES ($1, $2, $3, CASE WHEN $3 = 'snoozed' THEN now() + make_interval(days => $4::int) END)
       ON CONFLICT (user_id, key) DO UPDATE
         SET state = EXCLUDED.state, until = EXCLUDED.until, updated_at = now()`,
      [a.userId, body.key, body.state, body.days ?? 0],
    );
    // keep the table small: states for things long gone are of no use
    await pool.query(
      `DELETE FROM notification_state WHERE user_id = $1 AND updated_at < now() - interval '120 days'`,
      [a.userId],
    );
    return { ok: true };
  });

  app.post("/api/notifications/read-all", async (request) => {
    const a = requireAuth(request);
    const all = await feed(a, todayIn(a.settings.timezone));
    if (all.length > 0) {
      await pool.query(
        `INSERT INTO notification_state (user_id, key, state)
         SELECT $1, k, 'read' FROM unnest($2::text[]) AS k
         ON CONFLICT (user_id, key) DO UPDATE SET state = 'read', until = NULL, updated_at = now()
           WHERE notification_state.state <> 'dismissed'`,
        [a.userId, all.map((i) => i.key)],
      );
    }
    return { ok: true, count: all.length };
  });

  // ---------------------------------------------------------------- reminders
  type ReminderRow = {
    id: string;
    title: string;
    note: string;
    due_on: string;
    repeat: string;
    shared: boolean;
    done_at: string | null;
    mine: boolean;
  };
  const reminderOut = (r: ReminderRow) => ({
    id: r.id,
    title: r.title,
    note: r.note,
    dueOn: r.due_on,
    repeat: r.repeat,
    shared: r.shared,
    doneAt: r.done_at,
    mine: r.mine,
  });
  const REMINDER_COLS = `id, title, note, to_char(due_on,'YYYY-MM-DD') AS due_on, repeat,
                         (user_id IS NULL) AS shared, done_at::text, (created_by = $2) AS mine`;

  app.get("/api/reminders", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query<ReminderRow>(
      `SELECT ${REMINDER_COLS} FROM reminders
        WHERE household_id = $1 AND (user_id IS NULL OR user_id = $2 OR created_by = $2)
          AND (done_at IS NULL OR done_at > now() - interval '7 days')
        ORDER BY done_at IS NOT NULL, due_on LIMIT 200`,
      [a.householdId, a.userId],
    );
    return { reminders: rows.map(reminderOut) };
  });

  app.post("/api/reminders", async (request, reply) => {
    const a = requireWriter(request);
    const b = ReminderInput.parse(request.body);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO reminders (household_id, created_by, user_id, title, note, due_on, repeat, anchor_day)
       VALUES ($1, $2, $3, $4, $5, $6, $7, extract(day FROM $6::date)::int) RETURNING id`,
      [a.householdId, a.userId, b.shared ? null : a.userId, b.title, b.note, b.dueOn, b.repeat],
    );
    return reply.code(201).send({ id: rows[0]?.id });
  });

  app.patch<{ Params: { id: string } }>("/api/reminders/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const b = ReminderInput.partial().parse(request.body);
    const { rowCount } = await pool.query(
      `UPDATE reminders SET
          title = COALESCE($4, title), note = COALESCE($5, note),
          due_on = COALESCE($6::date, due_on), repeat = COALESCE($7, repeat),
          anchor_day = CASE WHEN $6::date IS NULL THEN anchor_day ELSE extract(day FROM $6::date)::int END
        WHERE id = $1 AND household_id = $2 AND (created_by = $3 OR user_id = $3)`,
      [id, a.householdId, a.userId, b.title ?? null, b.note ?? null, b.dueOn ?? null, b.repeat ?? null],
    );
    if (!rowCount) throw notFound("Reminder");
    return { ok: true };
  });

  /** Done: a one-off is closed; a repeating one moves to its next date. */
  app.post<{ Params: { id: string } }>("/api/reminders/:id/done", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const cur = await pool.query<{ due_on: string; repeat: string; anchor_day: number | null }>(
      `SELECT to_char(due_on,'YYYY-MM-DD') AS due_on, repeat, anchor_day FROM reminders
        WHERE id = $1 AND household_id = $2 AND done_at IS NULL
          AND (user_id IS NULL OR user_id = $3 OR created_by = $3)`,
      [id, a.householdId, a.userId],
    );
    const r = cur.rows[0];
    const rowCount = r ? 1 : 0;
    if (r) {
      // a repeating reminder moves to its next real date (kept to the day it was set for), never just one step on
      const next =
        r.repeat === "none"
          ? null
          : nextRepeatDate(
              r.due_on,
              r.repeat as "weekly" | "monthly" | "yearly",
              r.anchor_day ?? Number(r.due_on.slice(8, 10)),
              todayIn(a.settings.timezone),
            );
      await pool.query(
        `UPDATE reminders SET due_on = COALESCE($2::date, due_on), done_at = CASE WHEN $2::date IS NULL THEN now() ELSE NULL END
          WHERE id = $1`,
        [id, next],
      );
    }
    if (!rowCount) throw notFound("Reminder");
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/reminders/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const { rowCount } = await pool.query(
      `DELETE FROM reminders WHERE id = $1 AND household_id = $2 AND (created_by = $3 OR user_id = $3)`,
      [id, a.householdId, a.userId],
    );
    if (!rowCount) throw notFound("Reminder");
    return { ok: true };
  });

  // ---------------------------------------------------------------- search
  app.get("/api/search", async (request) => {
    const a = requireAuth(request);
    const { q: raw } = z.object({ q: z.string().trim().max(80).default("") }).parse(request.query);
    if (raw.length < 2) return { q: raw, results: [] };
    const like = `%${escapeLike(raw)}%`;
    const minor = asMinor(raw);
    const visible = await visiblePersonIds(pool, a);
    const people = visible === "all" ? null : visible;
    const h = a.householdId;
    const u = a.userId;

    const [tx, acc, bills, goals, ppl, docs, merch, cats] = await Promise.all([
      pool.query<{
        id: string;
        payee: string;
        memo: string;
        posted_on: string;
        amount_minor: string;
        currency: string;
        account: string;
      }>(
        `SELECT t.id, t.payee, t.memo, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text,
                trim(a.currency) AS currency, a.name AS account
           FROM transactions t JOIN accounts a ON a.id = t.account_id
          WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
            -- one lookup per column, joined: Postgres prices an OR of text-index conditions as a full scan
            AND t.id IN (SELECT id FROM transactions WHERE household_id = $1 AND payee ILIKE $3
                         UNION SELECT id FROM transactions WHERE household_id = $1 AND memo ILIKE $3
                         UNION SELECT id FROM transactions WHERE household_id = $1 AND notes ILIKE $3
                         UNION SELECT id FROM transactions WHERE household_id = $1
                                  AND (amount_minor = $4::bigint OR amount_minor = -$4::bigint))
          ORDER BY t.posted_on DESC, t.id DESC LIMIT 6`,
        [h, u, like, minor],
      ),
      pool.query<{ id: string; name: string; institution: string; kind: string }>(
        `SELECT id, name, institution, kind FROM accounts
          WHERE household_id = $1 AND ($2::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($2::uuid))) AND (name ILIKE $3 OR institution ILIKE $3)
          ORDER BY archived, name LIMIT 5`,
        [h, u, like],
      ),
      pool.query<{ id: string; name: string; kind: string; status: string }>(
        `SELECT id, name, kind, status FROM recurring_series
          WHERE household_id = $1 AND status <> 'ended' AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))
            AND (name ILIKE $3 OR payee ILIKE $3)
          ORDER BY name LIMIT 5`,
        [h, u, like],
      ),
      pool.query<{ id: string; name: string; state: string }>(
        `SELECT g.id, g.name, g.state FROM goals g
          WHERE g.household_id = $1 AND g.name ILIKE $2
            AND NOT EXISTS (SELECT 1 FROM goal_accounts ga
                             WHERE ga.goal_id = g.id AND NOT ($3::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($3::uuid))))
          ORDER BY g.name LIMIT 5`,
        [h, like, u],
      ),
      pool.query<{ id: string; name: string; relationship: string }>(
        `SELECT id, name, relationship FROM people
          WHERE household_id = $1 AND name ILIKE $2 AND active ORDER BY name LIMIT 5`,
        [h, like],
      ),
      pool.query<{ id: string; title: string; doc_type: string }>(
        `SELECT id, title, doc_type FROM documents
          WHERE household_id = $1 AND title ILIKE $2 AND ($3::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($3::uuid)))
            AND ($4::uuid[] IS NULL OR person_id IS NULL OR person_id = ANY($4::uuid[]))
          ORDER BY created_at DESC LIMIT 5`,
        [h, like, u, people],
      ),
      pool.query<{ id: string; name: string }>(
        `SELECT id, name FROM merchants WHERE household_id = $1 AND name ILIKE $2 ORDER BY name LIMIT 5`,
        [h, like],
      ),
      pool.query<{ id: string; name: string; kind: string }>(
        `SELECT id, name, kind FROM categories WHERE household_id = $1 AND name ILIKE $2 ORDER BY name LIMIT 5`,
        [h, like],
      ),
    ]);

    // the family ledger and pots are household-wide records; pots follow their goal's account privacy
    const [props, holds, pols, funds, pend, pots] = await Promise.all([
      pool.query<{ id: string; name: string; kind: string; address: string }>(
        `SELECT id, name, kind, address FROM properties
          WHERE household_id = $1 AND (name ILIKE $2 OR address ILIKE $2) ORDER BY name LIMIT 4`,
        [h, like],
      ),
      pool.query<{ id: string; name: string; kind: string }>(
        `SELECT id, name, kind FROM holdings
          WHERE household_id = $1 AND status IN ('held','pledged') AND name ILIKE $2 ORDER BY name LIMIT 4`,
        [h, like],
      ),
      pool.query<{ id: string; name: string; insurer: string; kind: string }>(
        `SELECT id, name, insurer, kind FROM policies
          WHERE household_id = $1 AND (name ILIKE $2 OR insurer ILIKE $2) ORDER BY name LIMIT 4`,
        [h, like],
      ),
      pool.query<{ id: string; name: string }>(
        `SELECT id, name FROM sinking_funds WHERE household_id = $1 AND status = 'active' AND name ILIKE $2
          ORDER BY name LIMIT 4`,
        [h, like],
      ),
      pool.query<{ id: string; counterparty: string; description: string; direction: string }>(
        `SELECT id, counterparty, description, direction FROM pending_items
          WHERE household_id = $1 AND status = 'open' AND (counterparty ILIKE $2 OR description ILIKE $2)
          ORDER BY due_on NULLS LAST LIMIT 4`,
        [h, like],
      ),
      pool.query<{ id: string; name: string; goal: string }>(
        `SELECT p.id, p.name, g.name AS goal FROM goal_pots p JOIN goals g ON g.id = p.goal_id
          WHERE p.household_id = $1 AND p.name ILIKE $2
            AND NOT EXISTS (SELECT 1 FROM goal_accounts ga
                             WHERE ga.goal_id = g.id AND NOT ($3::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($3::uuid))))
          ORDER BY p.name LIMIT 4`,
        [h, like, u],
      ),
    ]);

    const enc = encodeURIComponent;
    const results = [
      ...tx.rows.map((r) => ({
        type: "transaction",
        id: r.id,
        title: cleanPayee(r.payee) || r.memo || "Transaction",
        subtitle: `${r.posted_on} · ${r.account}`,
        amountMinor: r.amount_minor,
        currency: r.currency,
        link: `/transactions?q=${enc(r.payee || raw)}`,
      })),
      ...acc.rows.map((r) => ({
        type: "account",
        id: r.id,
        title: r.name,
        subtitle: [r.institution, r.kind.replace("_", " ")].filter(Boolean).join(" · "),
        link: `/transactions?account=${r.id}`,
      })),
      ...bills.rows.map((r) => ({
        type: "bill",
        id: r.id,
        title: r.name,
        subtitle: `${r.kind}${r.status === "active" ? "" : ` · ${r.status}`}`,
        link: "/bills",
      })),
      ...goals.rows.map((r) => ({
        type: "goal",
        id: r.id,
        title: r.name,
        subtitle: r.state,
        link: "/goals",
      })),
      ...ppl.rows.map((r) => ({
        type: "person",
        id: r.id,
        title: r.name,
        subtitle: r.relationship.replace(/_/g, " "),
        link: `/people/${r.id}`,
      })),
      ...docs.rows.map((r) => ({
        type: "document",
        id: r.id,
        title: r.title,
        subtitle: r.doc_type,
        link: "/documents",
      })),
      ...merch.rows.map((r) => ({
        type: "merchant",
        id: r.id,
        title: r.name,
        subtitle: "Payee",
        link: `/transactions?q=${enc(r.name)}`,
      })),
      ...cats.rows.map((r) => ({
        type: "category",
        id: r.id,
        title: r.name,
        subtitle: r.kind,
        link: `/transactions?category=${r.id}`,
      })),
      ...props.rows.map((r) => ({
        type: "property",
        id: r.id,
        title: r.name,
        subtitle: [r.kind, r.address].filter(Boolean).join(" · "),
        link: "/properties",
      })),
      ...holds.rows.map((r) => ({
        type: "holding",
        id: r.id,
        title: r.name,
        subtitle: r.kind,
        link: "/holdings",
      })),
      ...pols.rows.map((r) => ({
        type: "policy",
        id: r.id,
        title: r.name,
        subtitle: [r.insurer, r.kind].filter(Boolean).join(" · "),
        link: "/policies",
      })),
      ...funds.rows.map((r) => ({
        type: "fund",
        id: r.id,
        title: r.name,
        subtitle: "Sinking fund",
        link: "/plan?tab=funds",
      })),
      ...pend.rows.map((r) => ({
        type: "pending",
        id: r.id,
        title: r.counterparty || r.description || "Pending",
        subtitle: r.direction === "receivable" ? "Owed to you" : "You owe",
        link: "/bills?tab=pending",
      })),
      ...pots.rows.map((r) => ({
        type: "pot",
        id: r.id,
        title: r.name,
        subtitle: `Part of ${r.goal}`,
        link: "/plan?tab=goals",
      })),
    ];
    return { q: raw, results };
  });
}
