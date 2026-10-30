/**
 * Recipes (H-R9): list, create, edit, delete, run, and see what each run did. Running a recipe prepares its steps through the
 * action registry as the assistant does: a change waits on a confirm card, a read runs. Nothing changes data on its own.
 */
import { Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { runAction } from "../actions/executor.js";
import type { ActionRegistry } from "../actions/registry.js";
import { requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, forbidden, HttpError, notFound } from "../errors.js";
import { checkSteps, RecipeSchedule, RecipeStep } from "../recipes-service.js";

const Body = z.object({
  name: z.string().trim().min(1).max(80),
  steps: z.array(RecipeStep).min(1).max(8),
  schedule: RecipeSchedule.default({ kind: "manual" }),
  trust: z.boolean().default(false),
});

interface Row {
  id: string;
  owner_user_id: string;
  name: string;
  steps: unknown;
  schedule: unknown;
  trust: boolean;
  last_prepared_on: string | null;
}
const shape = (r: Row) => ({ id: r.id, name: r.name, steps: r.steps, schedule: r.schedule, trust: r.trust, lastPreparedOn: r.last_prepared_on, ownerUserId: r.owner_user_id });
const COLS = "id, owner_user_id, name, steps, schedule, trust, to_char(last_prepared_on,'YYYY-MM-DD') AS last_prepared_on";

export function recipeRoutes(registry: ActionRegistry) {
  return async function routes(app: FastifyInstance): Promise<void> {
    const { pool } = app;

    async function load(householdId: string, id: string): Promise<Row> {
      const r = await pool.query<Row>(`SELECT ${COLS} FROM recipes WHERE id = $1 AND household_id = $2`, [id, householdId]);
      if (!r.rows[0]) throw notFound("Recipe not found");
      return r.rows[0];
    }
    // the person who made a recipe, or an owner or admin, may change or remove it
    const mayEdit = (a: { userId: string; role: string }, r: Row) => r.owner_user_id === a.userId || a.role === "owner" || a.role === "admin";

    app.get("/", async (request) => {
      const a = requireWriter(request);
      const rows = await pool.query<Row & { last_run_at: string | null }>(
        `SELECT ${COLS}, (SELECT max(ran_at)::text FROM recipe_runs x WHERE x.recipe_id = recipes.id) AS last_run_at
           FROM recipes WHERE household_id = $1 ORDER BY lower(name)`,
        [a.householdId],
      );
      return { recipes: rows.rows.map((r) => ({ ...shape(r), lastRunAt: r.last_run_at })) };
    });

    app.post("/", async (request, reply) => {
      const a = requireWriter(request);
      const body = Body.parse(request.body);
      const problem = checkSteps(registry, body.steps, a.role);
      if (problem) throw badRequest(problem);
      const ins = await pool.query<{ id: string }>(
        `INSERT INTO recipes (household_id, owner_user_id, name, steps, schedule, trust)
         VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6) RETURNING id`,
        [a.householdId, a.userId, body.name, JSON.stringify(body.steps), JSON.stringify(body.schedule), body.trust],
      );
      const id = ins.rows[0]?.id as string;
      await audit(pool, request, "recipe.create", "recipe", id);
      return reply.status(201).send({ id });
    });

    app.patch<{ Params: { id: string } }>("/:id", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const cur = await load(a.householdId, id);
      if (!mayEdit(a, cur)) throw forbidden();
      const body = Body.partial().parse(request.body);
      if (body.steps) {
        const problem = checkSteps(registry, body.steps, a.role);
        if (problem) throw badRequest(problem);
      }
      await pool.query(
        `UPDATE recipes SET name = COALESCE($3, name), steps = COALESCE($4::jsonb, steps), schedule = COALESCE($5::jsonb, schedule),
                trust = COALESCE($6, trust), updated_at = now()
          WHERE id = $1 AND household_id = $2`,
        [id, a.householdId, body.name ?? null, body.steps ? JSON.stringify(body.steps) : null, body.schedule ? JSON.stringify(body.schedule) : null, body.trust ?? null],
      );
      await audit(pool, request, "recipe.update", "recipe", id);
      return { ok: true };
    });

    app.delete<{ Params: { id: string } }>("/:id", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const cur = await load(a.householdId, id);
      if (!mayEdit(a, cur)) throw forbidden();
      await pool.query("DELETE FROM recipes WHERE id = $1 AND household_id = $2", [id, a.householdId]);
      await audit(pool, request, "recipe.delete", "recipe", id);
      return { ok: true };
    });

    /** Run it now: reads run, changes become cards the person accepts or skips. A step that cannot be prepared stops the run. */
    app.post<{ Params: { id: string } }>("/:id/run", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const recipe = await load(a.householdId, id);
      const steps = z.array(RecipeStep).parse(recipe.steps);
      const outcome: { step: number; action: string; status: string; runId?: string; description?: string; error?: string }[] = [];
      for (const [i, s] of steps.entries()) {
        try {
          // the "agent" source is what makes every change wait for an Accept
          const r = await runAction(app, request, registry, s.action, s.input, { source: "agent" });
          outcome.push({ step: i + 1, action: s.action, status: r.status, runId: r.runId, description: r.proposal?.description, error: r.error });
          if (r.status === "failed") break;
        } catch (err) {
          outcome.push({ step: i + 1, action: s.action, status: "failed", error: err instanceof HttpError || err instanceof Error ? err.message : "failed" });
          break;
        }
      }
      await pool.query(
        "INSERT INTO recipe_runs (recipe_id, household_id, user_id, trigger, outcome) VALUES ($1,$2,$3,'manual',$4::jsonb)",
        [id, a.householdId, a.userId, JSON.stringify(outcome)],
      );
      await audit(pool, request, "recipe.run", "recipe", id, { steps: outcome.length });
      return { results: outcome, waiting: outcome.filter((o) => o.status === "proposed").length };
    });

    app.get<{ Params: { id: string } }>("/:id/runs", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      await load(a.householdId, id);
      const rows = await pool.query<{ id: string; trigger: string; outcome: unknown; ran_at: string }>(
        "SELECT id, trigger, outcome, ran_at::text FROM recipe_runs WHERE recipe_id = $1 AND household_id = $2 ORDER BY ran_at DESC LIMIT 50",
        [id, a.householdId],
      );
      return { runs: rows.rows.map((r) => ({ id: r.id, trigger: r.trigger, outcome: r.outcome, ranAt: r.ran_at })) };
    });
  };
}
