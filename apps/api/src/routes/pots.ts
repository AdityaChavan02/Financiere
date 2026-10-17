/**
 * Pots: a goal divided into smaller targets with their own dates. A pot's saved amount is the sum of what has been
 * put in and taken out; its status says whether it is on track and how much more each month it is asking for.
 */
import { HexColor, IsoDateString, MinorString, potStatus, rankByEffort, todayIn, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";

const PotInput = z.object({
  name: z.string().trim().min(1).max(80),
  targetMinor: MinorString.refine((s) => BigInt(s) > 0n, "The target must be more than zero"),
  targetDate: IsoDateString.nullable().default(null),
  color: HexColor.default("#0b7a57"),
  notes: z.string().trim().max(500).default(""),
});

interface PotRow {
  id: string;
  goal_id: string;
  goal_name: string;
  currency: string;
  name: string;
  target_minor: string;
  target_date: string | null;
  color: string;
  notes: string;
  saved: string;
  added90: string;
}

export async function potRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  /** A goal is visible when none of the accounts it draws on is hidden from this person. */
  const GOAL_VISIBLE = `NOT EXISTS (SELECT 1 FROM goal_accounts ga WHERE ga.goal_id = g.id AND NOT ($2::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($2::uuid))))`;

  /** The pace window (days of recent saving) comes from the household's settings: a validated whole number. */
  const selectPots = (paceDays: number) => `
    SELECT p.id, p.goal_id, g.name AS goal_name, trim(g.currency) AS currency, p.name,
           p.target_minor::text, to_char(p.target_date,'YYYY-MM-DD') AS target_date, p.color, p.notes,
           COALESCE((SELECT sum(amount_minor) FROM goal_pot_entries e WHERE e.pot_id = p.id), 0)::text AS saved,
           COALESCE((SELECT sum(amount_minor) FROM goal_pot_entries e
                      WHERE e.pot_id = p.id AND e.on_date > $3::date - ${paceDays}), 0)::text AS added90
      FROM goal_pots p JOIN goals g ON g.id = p.goal_id
     WHERE p.household_id = $1 AND ${GOAL_VISIBLE}`;

  function present(r: PotRow, today: string) {
    const s = potStatus(
      {
        targetMinor: BigInt(r.target_minor),
        savedMinor: BigInt(r.saved),
        targetDate: r.target_date,
        addedLast90Minor: BigInt(r.added90),
      },
      today,
    );
    return {
      pot: {
        id: r.id,
        goalId: r.goal_id,
        goalName: r.goal_name,
        currency: r.currency,
        name: r.name,
        targetMinor: r.target_minor,
        targetDate: r.target_date,
        color: r.color,
        notes: r.notes,
        savedMinor: r.saved,
      },
      status: s,
    };
  }
  const out = (p: ReturnType<typeof present>) => ({
    ...p.pot,
    state: p.status.state,
    percent: p.status.percent,
    remainingMinor: p.status.remainingMinor.toString(),
    daysLeft: p.status.daysLeft,
    neededPerMonthMinor: p.status.neededPerMonthMinor?.toString() ?? null,
    pacePerMonthMinor: p.status.pacePerMonthMinor.toString(),
    extraPerMonthMinor: p.status.extraPerMonthMinor.toString(),
  });

  // every pot in the household, most effort needed first
  app.get("/api/pots", async (request) => {
    const a = requireAuth(request);
    const today = todayIn(a.settings.timezone);
    const { rows } = await pool.query<PotRow>(
      `${selectPots(a.settings.goalPaceDays)} ORDER BY p.created_at`,
      [a.householdId, a.userId, today],
    );
    const ranked = rankByEffort(rows.map((r) => present(r, today)).map((p) => ({ ...p, status: p.status })));
    return { pots: ranked.map(out) };
  });

  app.get<{ Params: { id: string } }>("/api/goals/:id/pots", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const today = todayIn(a.settings.timezone);
    const goal = await pool.query<{ target_minor: string; currency: string }>(
      `SELECT g.target_minor::text, trim(g.currency) AS currency FROM goals g
        WHERE g.id = $1 AND g.household_id = $3 AND ${GOAL_VISIBLE}`,
      [id, a.userId, a.householdId],
    );
    if (!goal.rows[0]) throw notFound("That goal");
    const { rows } = await pool.query<PotRow>(
      `${selectPots(a.settings.goalPaceDays)} AND p.goal_id = $4 ORDER BY p.sort, p.created_at`,
      [a.householdId, a.userId, today, id],
    );
    const pots = rows.map((r) => present(r, today));
    const potTargets = pots.reduce((s, p) => s + BigInt(p.pot.targetMinor), 0n);
    const potSaved = pots.reduce((s, p) => s + BigInt(p.pot.savedMinor), 0n);
    return {
      goalTargetMinor: goal.rows[0].target_minor,
      currency: goal.rows[0].currency,
      pots: rankByEffort(pots).map(out),
      summary: {
        potTargetsMinor: potTargets.toString(),
        potSavedMinor: potSaved.toString(),
        // positive: the goal asks for more than its pots add up to; negative: the pots exceed the goal
        unplannedMinor: (BigInt(goal.rows[0].target_minor) - potTargets).toString(),
      },
    };
  });

  app.post<{ Params: { id: string } }>("/api/goals/:id/pots", async (request, reply) => {
    const a = requireWriter(request);
    const goalId = Uuid.parse(request.params.id);
    const b = PotInput.parse(request.body);
    const g = await pool.query<{ currency: string }>(
      `SELECT trim(g.currency) AS currency FROM goals g WHERE g.id = $1 AND g.household_id = $3 AND ${GOAL_VISIBLE}`,
      [goalId, a.userId, a.householdId],
    );
    if (!g.rows[0]) throw notFound("That goal");
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO goal_pots (household_id, goal_id, name, target_minor, target_date, color, notes, sort)
       VALUES ($1, $2, $3, $4::bigint, $5::date, $6, $7,
               COALESCE((SELECT max(sort) + 1 FROM goal_pots WHERE goal_id = $2), 0))
       RETURNING id`,
      [a.householdId, goalId, b.name, b.targetMinor, b.targetDate, b.color, b.notes],
    );
    await audit(pool, request, "pot.create", "goal_pot", rows[0]?.id ?? "");
    return reply.code(201).send({ id: rows[0]?.id });
  });

  async function ownPot(householdId: string, userId: string, id: string): Promise<boolean> {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM goal_pots p JOIN goals g ON g.id = p.goal_id
        WHERE p.id = $1 AND p.household_id = $3 AND ${GOAL_VISIBLE}`,
      [id, userId, householdId],
    );
    return (rowCount ?? 0) > 0;
  }

  app.patch<{ Params: { id: string } }>("/api/goal-pots/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const b = PotInput.partial().parse(request.body);
    if (!(await ownPot(a.householdId, a.userId, id))) throw notFound("That pot");
    const { rowCount } = await pool.query(
      `UPDATE goal_pots SET
          name = COALESCE($2, name), target_minor = COALESCE($3::bigint, target_minor),
          target_date = CASE WHEN $4::boolean THEN $5::date ELSE target_date END,
          color = COALESCE($6, color), notes = COALESCE($7, notes)
        WHERE id = $1`,
      [
        id,
        b.name ?? null,
        b.targetMinor ?? null,
        "targetDate" in (request.body as object),
        b.targetDate ?? null,
        b.color ?? null,
        b.notes ?? null,
      ],
    );
    if (!rowCount) throw notFound("That pot");
    await audit(pool, request, "pot.update", "goal_pot", id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/goal-pots/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    if (!(await ownPot(a.householdId, a.userId, id))) throw notFound("That pot");
    await pool.query("DELETE FROM goal_pots WHERE id = $1", [id]);
    await audit(pool, request, "pot.delete", "goal_pot", id);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/goal-pots/:id/entries", async (request, reply) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const b0 = z
      .object({
        amountMinor: MinorString.refine((s) => BigInt(s) !== 0n, "The amount cannot be zero"),
        onDate: IsoDateString.optional(),
        note: z.string().trim().max(200).default(""),
      })
      .parse(request.body);
    const b = { ...b0, onDate: b0.onDate ?? todayIn(a.settings.timezone) };
    if (!(await ownPot(a.householdId, a.userId, id))) throw notFound("That pot");
    const client = await pool.connect();
    let entryId: string | undefined;
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM goal_pots WHERE id = $1 FOR UPDATE", [id]);
      const cur = await client.query<{ saved: string }>(
        "SELECT COALESCE(sum(amount_minor), 0)::text AS saved FROM goal_pot_entries WHERE pot_id = $1",
        [id],
      );
      if (BigInt(cur.rows[0]?.saved ?? "0") + BigInt(b.amountMinor) < 0n)
        throw badRequest("That would take out more than is in the pot");
      const ins = await client.query<{ id: string }>(
        `INSERT INTO goal_pot_entries (pot_id, on_date, amount_minor, note) VALUES ($1, $2::date, $3::bigint, $4) RETURNING id`,
        [id, b.onDate, b.amountMinor, b.note],
      );
      entryId = ins.rows[0]?.id;
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    await audit(pool, request, "pot.entry", "goal_pot", id, { amount: b.amountMinor });
    return reply.code(201).send({ id: entryId });
  });
}
