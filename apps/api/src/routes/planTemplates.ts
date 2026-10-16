/**
 * Plan templates: list the built-in ones and the person's own, choose one, and make a new one from a few answers
 * about how they feel about money. Choosing a template lays its settings over the person's plan assumptions.
 */

import { randomUUID } from "node:crypto";
import {
  applyTemplateAssumptions,
  DEFAULT_ASSUMPTIONS,
  designTemplate,
  normaliseAssumptions,
  type PlanTemplate,
  TemplateAnswersSchema,
  templateBlendedReturn,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";
import {
  activeTemplateId,
  BUILT_IN_TEMPLATES,
  customTemplates,
  TEMPLATE_PREF,
} from "../plan-template-service.js";

const Id = z.object({ id: z.string().min(1).max(64) });
const Create = TemplateAnswersSchema.and(z.object({ activate: z.boolean().default(true) }));

export async function planTemplateRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  async function setActive(userId: string, template: PlanTemplate): Promise<void> {
    await pool.query(
      `INSERT INTO user_preferences (user_id, key, value) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [userId, TEMPLATE_PREF, JSON.stringify(template.id)],
    );
    // the template's settings become the person's own starting point; they can still change any of them
    const saved = await pool.query<{ value: unknown }>(
      "SELECT value FROM user_preferences WHERE user_id = $1 AND key = 'plan.assumptions'",
      [userId],
    );
    const next = applyTemplateAssumptions(
      normaliseAssumptions(saved.rows[0]?.value ?? DEFAULT_ASSUMPTIONS),
      template,
    );
    await pool.query(
      `INSERT INTO user_preferences (user_id, key, value) VALUES ($1, 'plan.assumptions', $2::jsonb)
       ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [userId, JSON.stringify(next)],
    );
  }

  app.get("/api/plan/templates", async (request) => {
    const a = requireAuth(request);
    const [custom, active] = await Promise.all([
      customTemplates(pool, a.householdId, a.userId),
      activeTemplateId(pool, a.userId),
    ]);
    const all = [...BUILT_IN_TEMPLATES, ...custom];
    const current = all.find((t) => t.id === active) ?? BUILT_IN_TEMPLATES[0];
    const base = normaliseAssumptions(
      (
        await pool.query<{ value: unknown }>(
          "SELECT value FROM user_preferences WHERE user_id = $1 AND key = 'plan.assumptions'",
          [a.userId],
        )
      ).rows[0]?.value,
    );
    return {
      activeId: current?.id,
      templates: all.map((t) => ({
        ...t,
        // what the mix is expected to earn on the assumptions in use, so the figure is the one the plan projects
        expectedReturnPct: templateBlendedReturn(t, applyTemplateAssumptions(base, t)),
      })),
    };
  });

  /** Show what a set of answers would become, without saving it (the wizard's live preview). */
  app.post("/api/plan/templates/preview", async (request) => {
    requireAuth(request);
    const answers = TemplateAnswersSchema.parse(request.body);
    const t = designTemplate(answers, "preview");
    return {
      template: {
        ...t,
        expectedReturnPct: templateBlendedReturn(t, applyTemplateAssumptions(DEFAULT_ASSUMPTIONS, t)),
      },
    };
  });

  app.post("/api/plan/templates", async (request, reply) => {
    const a = requireWriter(request);
    const { activate, ...answers } = Create.parse(request.body);
    const count = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM plan_templates WHERE user_id = $1",
      [a.userId],
    );
    if (Number(count.rows[0]?.n ?? 0) >= 20) throw badRequest("You can keep up to 20 templates of your own");
    const id = randomUUID();
    const t = designTemplate(answers, id);
    await pool.query(
      `INSERT INTO plan_templates (id, household_id, user_id, name, answers, spec) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
      [id, a.householdId, a.userId, t.name, JSON.stringify(answers), JSON.stringify(t)],
    );
    if (activate) await setActive(a.userId, t);
    await audit(pool, request, "plan.template.create", "plan_template", id, { name: t.name });
    return reply
      .status(201)
      .send({ template: t, activeId: activate ? id : await activeTemplateId(pool, a.userId) });
  });

  /** Change the answers; the template is rebuilt the same way. */
  app.put<{ Params: { id: string } }>("/api/plan/templates/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = Id.parse(request.params);
    const answers = TemplateAnswersSchema.parse(request.body);
    const t = designTemplate(answers, id);
    const { rowCount } = await pool.query(
      `UPDATE plan_templates SET name = $4, answers = $5::jsonb, spec = $6::jsonb, updated_at = now()
        WHERE id = $1 AND household_id = $2 AND user_id = $3`,
      [id, a.householdId, a.userId, t.name, JSON.stringify(answers), JSON.stringify(t)],
    );
    if (!rowCount) throw notFound("That template");
    if ((await activeTemplateId(pool, a.userId)) === id) await setActive(a.userId, t);
    await audit(pool, request, "plan.template.update", "plan_template", id);
    return { template: t };
  });

  app.put("/api/plan/templates/active", async (request) => {
    const a = requireWriter(request);
    const { id } = Id.parse(request.body);
    const all = [...BUILT_IN_TEMPLATES, ...(await customTemplates(pool, a.householdId, a.userId))];
    const t = all.find((x) => x.id === id);
    if (!t) throw notFound("That template");
    await setActive(a.userId, t);
    await audit(pool, request, "plan.template.choose", "plan_template", t.id);
    return { activeId: t.id };
  });

  app.delete<{ Params: { id: string } }>("/api/plan/templates/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = Id.parse(request.params);
    const { rowCount } = await pool.query(
      "DELETE FROM plan_templates WHERE id = $1 AND household_id = $2 AND user_id = $3",
      [id, a.householdId, a.userId],
    );
    if (!rowCount) throw notFound("That template");
    if ((await activeTemplateId(pool, a.userId)) === id) {
      await pool.query("DELETE FROM user_preferences WHERE user_id = $1 AND key = $2", [
        a.userId,
        TEMPLATE_PREF,
      ]);
    }
    await audit(pool, request, "plan.template.delete", "plan_template", id);
    return { ok: true };
  });
}
