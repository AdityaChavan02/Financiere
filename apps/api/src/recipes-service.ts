/**
 * Recipes: saved multi-step requests made of registry actions (H-R9). A recipe never changes data by itself. Running it
 * prepares each step: a read runs and its result is kept in the log, and a change becomes a proposal that waits for the
 * person's Accept, exactly like a request made to the assistant. "Trust" only means the proposals are prepared ahead of the
 * recipe's day so they are waiting; nothing is executed without the Accept.
 */
import type pg from "pg";
import { z } from "zod";
import type { ActionRegistry } from "./actions/registry.js";

export const RecipeStep = z.object({
  action: z.string().min(3).max(60),
  input: z.record(z.unknown()).default({}),
});
export const RecipeSchedule = z.union([
  z.object({ kind: z.literal("manual") }),
  z.object({ kind: z.literal("monthly"), day: z.number().int().min(1).max(28) }),
]);
export type RecipeStepT = z.infer<typeof RecipeStep>;

export const MAX_STEPS = 8;

/** Why these steps cannot be saved, or null when every step is a real action the person may use and its input is valid. */
export function checkSteps(registry: ActionRegistry, steps: readonly RecipeStepT[], role: string): string | null {
  if (steps.length === 0) return "A recipe needs at least one step";
  if (steps.length > MAX_STEPS) return `A recipe can have up to ${MAX_STEPS} steps`;
  for (const [i, s] of steps.entries()) {
    const def = registry.get(s.action);
    if (!def) return `Step ${i + 1}: there is no action called ${s.action}`;
    if (!(def.roles as readonly string[]).includes(role)) return `Step ${i + 1}: ${s.action} is not something you may do`;
    const parsed = def.input.safeParse(s.input);
    if (!parsed.success) {
      return `Step ${i + 1} (${s.action}): ${parsed.error.issues.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; ")}`;
    }
  }
  return null;
}

/**
 * The daily pass: a trusted monthly recipe whose day has come, and that has not been prepared this month, gets a proposal
 * prepared for each of its changing steps (reads are skipped: there is nothing to confirm). Returns how many recipes were
 * prepared. Nothing here executes anything.
 */
export async function prepareDueRecipes(pool: pg.Pool, registry: ActionRegistry, today: string, householdId?: string): Promise<number> {
  const month = today.slice(0, 7);
  const day = Number(today.slice(8, 10));
  const due = await pool.query<{ id: string; household_id: string; owner_user_id: string; steps: RecipeStepT[]; role: string }>(
    `SELECT r.id, r.household_id, r.owner_user_id, r.steps, u.role
       FROM recipes r JOIN users u ON u.id = r.owner_user_id
      WHERE r.trust AND r.schedule->>'kind' = 'monthly' AND (r.schedule->>'day')::int <= $2
        AND (r.last_prepared_on IS NULL OR to_char(r.last_prepared_on, 'YYYY-MM') <> $1)
        AND NOT u.disabled AND ($3::uuid IS NULL OR r.household_id = $3)`,
    [month, day, householdId ?? null],
  );
  let prepared = 0;
  for (const r of due.rows) {
    const outcome: { step: number; action: string; status: string; runId?: string; error?: string }[] = [];
    for (const [i, s] of r.steps.entries()) {
      const def = registry.get(s.action);
      if (!def || def.http.method === "GET" || !(def.roles as readonly string[]).includes(r.role)) {
        outcome.push({ step: i + 1, action: s.action, status: def?.http.method === "GET" ? "skipped" : "failed", error: def ? undefined : "no such action" });
        continue;
      }
      const parsed = def.input.safeParse(s.input);
      if (!parsed.success) {
        outcome.push({ step: i + 1, action: s.action, status: "failed", error: "the saved input is no longer valid" });
        continue;
      }
      const ins = await pool.query<{ id: string }>(
        `INSERT INTO action_runs (household_id, user_id, action, source, risk_class, status, input)
         VALUES ($1,$2,$3,'job',$4,'proposed',$5) RETURNING id`,
        [r.household_id, r.owner_user_id, def.name, def.riskClass, JSON.stringify(parsed.data)],
      );
      outcome.push({ step: i + 1, action: s.action, status: "proposed", runId: ins.rows[0]?.id });
    }
    await pool.query("UPDATE recipes SET last_prepared_on = $2::date, updated_at = now() WHERE id = $1", [r.id, today]);
    await pool.query(
      "INSERT INTO recipe_runs (recipe_id, household_id, user_id, trigger, outcome) VALUES ($1,$2,$3,'schedule',$4::jsonb)",
      [r.id, r.household_id, r.owner_user_id, JSON.stringify(outcome)],
    );
    prepared++;
  }
  return prepared;
}
