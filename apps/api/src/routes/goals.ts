/**
 * Savings goals. A goal links to accounts (the whole account, or a fixed earmark of it) and is judged
 * by how much of those accounts backs it. Lifecycle: active <-> paused, active -> completed -> active
 * (reopen), any -> archived -> active. Completed and archived goals release their claim on accounts.
 */
import {
  CurrencyCode,
  HexColor,
  IsoDateString,
  MinorString,
  safeBigInt,
  todayIn,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, HttpError, notFound } from "../errors.js";
import { loadGoals, RELEASED, settlePledges } from "../goals-service.js";

const FUNDABLE = new Set(["bank", "cash", "investment"]);

const Link = z.object({ accountId: Uuid, allocatedMinor: MinorString.nullable().default(null) });
const GoalInput = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.enum(["one_off", "maintained"]).default("one_off"),
  currency: CurrencyCode.optional(),
  targetMinor: MinorString,
  targetDate: IsoDateString.nullable().default(null),
  targetMode: z.enum(["fixed", "months_of_expenses"]).default("fixed"),
  targetMonths: z.number().int().min(1).max(60).nullable().default(null),
  progressBasis: z.enum(["balance", "contributions"]).default("balance"),
  color: HexColor.default("#4da568"),
  icon: z.string().trim().max(40).default("target"),
  notes: z.string().trim().max(1000).default(""),
  accounts: z.array(Link).min(1).max(20),
});

export async function goalRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;
  const today = (who: { settings: { timezone: string } }) => todayIn(who.settings.timezone);

  async function assertLinks(
    db: Pick<pg.Pool, "query">,
    householdId: string,
    viewerId: string,
    currency: string,
    links: z.infer<typeof Link>[],
  ) {
    const ids = links.map((l) => l.accountId);
    if (new Set(ids).size !== ids.length) throw badRequest("An account can be linked once");
    const { rows } = await db.query<{ id: string; kind: string; currency: string }>(
      `SELECT id, kind, trim(currency) AS currency FROM accounts
        WHERE household_id = $1 AND id = ANY($2::uuid[]) AND ($3::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($3::uuid)))`,
      [householdId, ids, viewerId],
    );
    if (rows.length !== ids.length) throw badRequest("One of those accounts does not exist");
    for (const r of rows) {
      if (!FUNDABLE.has(r.kind))
        throw badRequest("Goals can be funded from bank, cash and investment accounts");
      if (r.currency !== currency) throw badRequest(`Linked accounts must be in ${currency}`);
    }
  }

  /** A whole-account claim is exclusive among live goals. Locks the accounts so two requests cannot both win. */
  async function assertNoWholeAccountClash(
    db: Pick<pg.Pool, "query">,
    householdId: string,
    goalId: string | null,
    accountIds: string[],
  ) {
    for (const id of [...accountIds].sort()) {
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`goal_acct:${id}`]);
    }
    const { rows } = await db.query<{ name: string }>(
      `SELECT g.name FROM goal_accounts ga JOIN goals g ON g.id = ga.goal_id
        WHERE g.household_id = $1 AND ga.account_id = ANY($2::uuid[]) AND ga.allocated_minor IS NULL
          AND g.state NOT IN ('completed','archived') AND ($3::uuid IS NULL OR g.id <> $3)
        LIMIT 1`,
      [householdId, accountIds, goalId],
    );
    if (rows[0]) {
      throw conflict(
        `That whole account already belongs to the goal "${rows[0].name}". Earmark an amount instead.`,
      );
    }
  }

  /** The goal, unless it touches an account this person may not see (then it does not exist for them). */
  async function ownGoal(
    db: Pick<pg.Pool, "query">,
    householdId: string,
    viewerId: string,
    id: string,
    lock = false,
  ) {
    const { rows } = await db.query<{
      id: string;
      kind: string;
      state: string;
      currency: string;
      target_minor: string;
      consumed_minor: string;
    }>(
      `SELECT id, kind, state, trim(currency) AS currency, target_minor::text, consumed_minor::text
         FROM goals g WHERE g.id = $1 AND g.household_id = $2
          AND NOT EXISTS (SELECT 1 FROM goal_accounts ga
                           WHERE ga.goal_id = g.id AND NOT ($3::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($3::uuid))))
        ${lock ? "FOR UPDATE OF g" : ""}`,
      [id, householdId, viewerId],
    );
    const g = rows[0];
    if (!g) throw notFound("Goal not found");
    return g;
  }

  app.get("/", async (request) => {
    const a = requireAuth(request);
    await settlePledges(pool, a.householdId);
    const goals = await loadGoals(pool, a.householdId, today(a), undefined, a.userId);
    const live = goals.filter((g) => g.state === "active" || g.state === "paused");
    return {
      goals,
      summary: {
        activeCount: goals.filter((g) => g.state === "active").length,
        behindCount: goals.filter((g) => g.state === "active" && g.status === "behind").length,
        // only goals in the household currency are summed: never add rupees to dollars
        setAsideMinor: live
          .filter((g) => g.currency === a.currency)
          .reduce((s, g) => s + BigInt(g.backingMinor), 0n)
          .toString(),
        currency: a.currency,
      },
    };
  });

  app.get<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    await settlePledges(pool, a.householdId);
    const [goal] = await loadGoals(pool, a.householdId, today(a), id, a.userId);
    if (!goal) throw notFound("Goal not found");
    return { goal };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = GoalInput.parse(request.body);
    const currency = input.currency ?? a.currency;
    const target = safeBigInt(input.targetMinor);
    if (target === null || target <= 0n) throw badRequest("The target must be above zero");
    if (input.kind === "maintained" && input.targetDate)
      throw badRequest("A reserve to keep has no target date");
    if (input.targetMode === "months_of_expenses" && !input.targetMonths)
      throw badRequest("Say how many months");
    if (input.targetMode === "months_of_expenses" && currency !== a.currency) {
      throw badRequest("Months-of-expenses targets work in your main currency");
    }
    for (const l of input.accounts) {
      if (l.allocatedMinor !== null && (safeBigInt(l.allocatedMinor) ?? -1n) < 0n)
        throw badRequest("Invalid earmark");
    }
    const id = await withTransaction(pool, async (db) => {
      await assertLinks(db, a.householdId, a.userId, currency, input.accounts);
      await assertNoWholeAccountClash(
        db,
        a.householdId,
        null,
        input.accounts.filter((l) => l.allocatedMinor === null).map((l) => l.accountId),
      );
      const g = await db.query<{ id: string }>(
        `INSERT INTO goals (household_id, name, kind, currency, target_minor, target_date, target_mode, target_months,
                            progress_basis, color, icon, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [
          a.householdId,
          input.name,
          input.kind,
          currency,
          input.targetMinor,
          input.targetDate,
          input.targetMode,
          input.targetMonths,
          input.progressBasis,
          input.color,
          input.icon,
          input.notes,
        ],
      );
      const goalId = g.rows[0]?.id as string;
      await db.query(
        `INSERT INTO goal_accounts (goal_id, account_id, allocated_minor)
         SELECT $1, x, y FROM unnest($2::uuid[], $3::bigint[]) AS t(x, y)`,
        [goalId, input.accounts.map((l) => l.accountId), input.accounts.map((l) => l.allocatedMinor)],
      );
      return goalId;
    });
    await audit(pool, request, "goal.create", "goal", id);
    return reply.status(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const patch = GoalInput.partial().parse(request.body);
    await withTransaction(pool, async (db) => {
      const g = await ownGoal(db, a.householdId, a.userId, id, true);
      if (g.state === "archived") throw conflict("Restore this goal before editing it");
      const consumed = BigInt(g.consumed_minor);
      if (patch.kind !== undefined && patch.kind !== g.kind && consumed > 0n) {
        throw conflict("This goal already has spending recorded, so its type cannot change");
      }
      if (patch.targetMinor !== undefined) {
        const t = safeBigInt(patch.targetMinor);
        if (t === null || t <= 0n) throw badRequest("The target must be above zero");
        if (t < consumed) throw conflict("The target cannot be below what has already been spent");
      }
      if (patch.currency !== undefined && patch.currency !== g.currency) {
        const n = await db.query("SELECT 1 FROM goal_accounts WHERE goal_id = $1 LIMIT 1", [id]);
        if (n.rowCount) throw conflict("The currency cannot change once accounts are linked");
      }
      const sets: string[] = [];
      const params: unknown[] = [];
      const set = (col: string, v: unknown) => {
        params.push(v);
        sets.push(`${col} = $${params.length}`);
      };
      if (patch.name !== undefined) set("name", patch.name);
      if (patch.kind !== undefined) set("kind", patch.kind);
      if (patch.targetMinor !== undefined) set("target_minor", patch.targetMinor);
      if (patch.targetDate !== undefined)
        set("target_date", patch.kind === "maintained" ? null : patch.targetDate);
      if (patch.targetMode !== undefined) set("target_mode", patch.targetMode);
      if (patch.targetMonths !== undefined) set("target_months", patch.targetMonths);
      if (patch.progressBasis !== undefined) set("progress_basis", patch.progressBasis);
      if (patch.color !== undefined) set("color", patch.color);
      if (patch.icon !== undefined) set("icon", patch.icon);
      if (patch.notes !== undefined) set("notes", patch.notes);
      if (sets.length > 0) {
        params.push(id);
        await db.query(`UPDATE goals SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
      }
      if (patch.accounts) {
        await assertLinks(db, a.householdId, a.userId, patch.currency ?? g.currency, patch.accounts);
        if (!RELEASED.has(g.state)) {
          await assertNoWholeAccountClash(
            db,
            a.householdId,
            id,
            patch.accounts.filter((l) => l.allocatedMinor === null).map((l) => l.accountId),
          );
        }
        await db.query("DELETE FROM goal_accounts WHERE goal_id = $1", [id]);
        await db.query(
          `INSERT INTO goal_accounts (goal_id, account_id, allocated_minor)
           SELECT $1, x, y FROM unnest($2::uuid[], $3::bigint[]) AS t(x, y)`,
          [id, patch.accounts.map((l) => l.accountId), patch.accounts.map((l) => l.allocatedMinor)],
        );
      }
    });
    await audit(pool, request, "goal.update", "goal", id, { fields: Object.keys(patch) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    await ownGoal(pool, a.householdId, a.userId, id);
    const res = await pool.query("DELETE FROM goals WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!res.rowCount) throw notFound("Goal not found");
    await audit(pool, request, "goal.delete", "goal", id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- lifecycle
  const TRANSITIONS: Record<string, { from: string[]; to: string }> = {
    pause: { from: ["active"], to: "paused" },
    resume: { from: ["paused"], to: "active" },
    complete: { from: ["active", "paused"], to: "completed" },
    archive: { from: ["active", "paused", "completed"], to: "archived" },
    unarchive: { from: ["archived"], to: "active" },
    reopen: { from: ["completed"], to: "active" },
  };

  app.post<{ Params: { id: string; action: string } }>("/:id/:action", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const t = TRANSITIONS[request.params.action];
    if (!t) throw notFound("Unknown action");
    await withTransaction(pool, async (db) => {
      const g = await ownGoal(db, a.householdId, a.userId, id, true);
      if (!t.from.includes(g.state)) throw conflict(`A ${g.state} goal cannot be ${request.params.action}d`);
      if (request.params.action === "complete" && g.kind === "maintained") {
        throw conflict("A reserve is kept, not completed. Pause or archive it instead.");
      }
      // coming back to life: its whole-account claims must not clash with a goal that took over
      if (RELEASED.has(g.state) && !RELEASED.has(t.to)) {
        const links = await db.query<{ account_id: string }>(
          "SELECT account_id FROM goal_accounts WHERE goal_id = $1 AND allocated_minor IS NULL",
          [id],
        );
        await assertNoWholeAccountClash(
          db,
          a.householdId,
          id,
          links.rows.map((l) => l.account_id),
        );
      }
      if (t.to === "completed") {
        const [view] = await loadGoals(db, a.householdId, today(a), id, a.userId);
        await db.query(
          "UPDATE goals SET state = 'completed', completed_minor = $2, completed_at = now() WHERE id = $1",
          [id, view?.backingMinor ?? "0"],
        );
      } else if (request.params.action === "reopen") {
        await db.query(
          "UPDATE goals SET state = 'active', completed_minor = NULL, completed_at = NULL WHERE id = $1",
          [id],
        );
      } else {
        await db.query("UPDATE goals SET state = $2 WHERE id = $1", [id, t.to]);
      }
    });
    await audit(pool, request, `goal.${request.params.action}`, "goal", id);
    return { ok: true };
  });

  /** Spend from a goal: the earmark shrinks and the amount counts as progress already used. */
  app.post<{ Params: { id: string } }>("/:id/consume", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const body = z.object({ amountMinor: MinorString, accountId: Uuid.optional() }).parse(request.body);
    const amount = safeBigInt(body.amountMinor);
    if (amount === null || amount <= 0n) throw badRequest("Enter an amount above zero");
    await withTransaction(pool, async (db) => {
      const g = await ownGoal(db, a.householdId, a.userId, id, true);
      if (g.kind === "maintained") throw conflict("A reserve is not spent down: use a goal with a target");
      if (g.state !== "active") throw conflict("Only an active goal can be spent from");
      const consumed = BigInt(g.consumed_minor);
      if (consumed + amount > BigInt(g.target_minor)) throw conflict("That is more than the goal's target");

      const links = await db.query<{ id: string; account_id: string; allocated_minor: string | null }>(
        "SELECT id, account_id, allocated_minor::text FROM goal_accounts WHERE goal_id = $1 FOR UPDATE",
        [id],
      );
      const link = body.accountId
        ? links.rows.find((l) => l.account_id === body.accountId)
        : links.rows.length === 1
          ? links.rows[0]
          : undefined;
      if (!link) throw badRequest("Choose which account the money came from");

      const [view] = await loadGoals(db, a.householdId, today(a), id, a.userId);
      const backed = BigInt(view?.accounts.find((x) => x.accountId === link.account_id)?.backingMinor ?? "0");
      if (link.allocated_minor !== null) {
        const have = BigInt(link.allocated_minor);
        if (amount > have) throw conflict("That is more than is earmarked on that account");
        await db.query("UPDATE goal_accounts SET allocated_minor = $2 WHERE id = $1", [
          link.id,
          (have - amount).toString(),
        ]);
      } else {
        if (amount > backed) throw conflict("That is more than that account holds for this goal");
        const stillNeeded = BigInt(g.target_minor) - consumed - amount;
        const next = backed < stillNeeded ? backed : stillNeeded;
        await db.query("UPDATE goal_accounts SET allocated_minor = $2 WHERE id = $1", [
          link.id,
          next.toString(),
        ]);
      }
      await db.query("UPDATE goals SET consumed_minor = consumed_minor + $2 WHERE id = $1", [
        id,
        amount.toString(),
      ]);
    });
    await audit(pool, request, "goal.consume", "goal", id, { amountMinor: body.amountMinor });
    return { ok: true };
  });

  // ---------------------------------------------------------------- pledges
  app.post<{ Params: { id: string } }>("/:id/pledges", async (request, reply) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const body = z
      .object({
        accountId: Uuid,
        kind: z.enum(["transfer", "manual_save"]).default("transfer"),
        amountMinor: MinorString,
        windowDays: z.number().int().min(1).max(60).default(7),
      })
      .parse(request.body);
    const amount = safeBigInt(body.amountMinor);
    if (amount === null || amount <= 0n) throw badRequest("Enter an amount above zero");
    const g = await ownGoal(pool, a.householdId, a.userId, id);
    if (g.state !== "active") throw conflict("Only an active goal can take a pledge");
    const link = await pool.query("SELECT 1 FROM goal_accounts WHERE goal_id = $1 AND account_id = $2", [
      id,
      body.accountId,
    ]);
    if (!link.rowCount) throw badRequest("That account is not linked to this goal");
    try {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO goal_pledges (household_id, goal_id, account_id, kind, amount_minor, currency, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(days => $7)) RETURNING id`,
        [a.householdId, id, body.accountId, body.kind, body.amountMinor, g.currency, body.windowDays],
      );
      return reply.status(201).send({ id: rows[0]?.id });
    } catch (err) {
      if ((err as { code?: string }).code === "23505")
        throw conflict("You already have an identical open pledge");
      throw err;
    }
  });

  app.post<{ Params: { id: string; pledgeId: string; action: string } }>(
    "/:id/pledges/:pledgeId/:action",
    async (request) => {
      const a = requireWriter(request);
      const goalId = Uuid.parse(request.params.id);
      const pledgeId = Uuid.parse(request.params.pledgeId);
      const action = request.params.action;
      if (action !== "cancel" && action !== "extend") throw notFound("Unknown action");
      const sql =
        action === "cancel"
          ? "UPDATE goal_pledges SET status = 'cancelled' WHERE id = $1 AND goal_id = $2 AND household_id = $3 AND status = 'open'"
          : "UPDATE goal_pledges SET expires_at = expires_at + interval '7 days' WHERE id = $1 AND goal_id = $2 AND household_id = $3 AND status = 'open'";
      const res = await pool.query(sql, [pledgeId, goalId, a.householdId]);
      if (!res.rowCount) throw new HttpError(409, "not_open", "That pledge is no longer open");
      return { ok: true };
    },
  );
}
