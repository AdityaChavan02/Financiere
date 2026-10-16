/**
 * Plan templates for one person: the built-in ones (in core) and the ones they made, plus which is in use.
 * Custom templates are read back through a schema, so a damaged row is skipped rather than breaking the page.
 */
import {
  type AssetClass,
  BUILT_IN_TEMPLATES,
  builtInTemplate,
  completeAllocation,
  DEFAULT_TEMPLATE_ID,
  type PlanTemplate,
  StoredTemplateSchema,
} from "@financer/core";
import type pg from "pg";

export const TEMPLATE_PREF = "plan.template";

interface Row {
  id: string;
  spec: unknown;
  answers: unknown;
  created_at: Date;
}

function fromRow(r: Row): (PlanTemplate & { answers: unknown }) | null {
  const parsed = StoredTemplateSchema.safeParse({ ...(r.spec as object), id: r.id, builtIn: false });
  if (!parsed.success) return null;
  const d = parsed.data;
  return {
    ...d,
    allocation: completeAllocation(d.allocation as Partial<Record<AssetClass, number>> | null),
    assumptions: d.assumptions as PlanTemplate["assumptions"],
    answers: r.answers,
  };
}

export async function customTemplates(
  pool: Pick<pg.Pool, "query">,
  householdId: string,
  userId: string,
): Promise<(PlanTemplate & { answers: unknown })[]> {
  const { rows } = await pool.query<Row>(
    `SELECT id, spec, answers, created_at FROM plan_templates
      WHERE household_id = $1 AND user_id = $2 ORDER BY created_at`,
    [householdId, userId],
  );
  return rows.map(fromRow).filter((t): t is NonNullable<typeof t> => t !== null);
}

export async function activeTemplateId(pool: Pick<pg.Pool, "query">, userId: string): Promise<string> {
  const { rows } = await pool.query<{ value: unknown }>(
    "SELECT value FROM user_preferences WHERE user_id = $1 AND key = $2",
    [userId, TEMPLATE_PREF],
  );
  return typeof rows[0]?.value === "string" ? rows[0].value : DEFAULT_TEMPLATE_ID;
}

/** One template the person may use: a built-in, or one of their own. */
export async function findTemplate(
  pool: Pick<pg.Pool, "query">,
  householdId: string,
  userId: string,
  id: string,
): Promise<PlanTemplate | null> {
  const builtIn = builtInTemplate(id);
  if (builtIn) return builtIn;
  return (await customTemplates(pool, householdId, userId)).find((t) => t.id === id) ?? null;
}

/** The template in use, or the default when it was deleted or never chosen. */
export async function activeTemplate(
  pool: Pick<pg.Pool, "query">,
  householdId: string,
  userId: string,
): Promise<PlanTemplate> {
  const id = await activeTemplateId(pool, userId);
  const builtIn = builtInTemplate(id);
  if (builtIn) return builtIn;
  const custom = (await customTemplates(pool, householdId, userId)).find((t) => t.id === id);
  return custom ?? (builtInTemplate(DEFAULT_TEMPLATE_ID) as PlanTemplate);
}

export { BUILT_IN_TEMPLATES };
