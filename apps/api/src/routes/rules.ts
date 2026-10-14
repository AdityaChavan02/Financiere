import { compileSafeRegex, RuleInput, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";
import { assertOwnCategory } from "./categories.js";

interface RuleRow {
  id: string;
  field: string;
  op: string;
  value: string;
  category_id: string;
  priority: number;
  active: boolean;
}

function validateRule(input: ReturnType<typeof RuleInput.parse>): void {
  if (input.field === "amount") {
    if (!/^\d{1,16}$/.test(input.value)) throw badRequest("Amount rules need a whole number of minor units");
    if (!["gt", "lt", "equals"].includes(input.op))
      throw badRequest("Amount rules use greater-than, less-than or equals");
  } else {
    if (["gt", "lt"].includes(input.op))
      throw badRequest("Text rules use contains, equals, starts-with or regex");
    if (input.op === "regex" && !compileSafeRegex(input.value))
      throw badRequest("That pattern is not allowed or not valid");
  }
}

export async function ruleRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query<RuleRow>(
      "SELECT id, field, op, value, category_id, priority, active FROM rules WHERE household_id = $1 ORDER BY priority, created_at",
      [a.householdId],
    );
    return {
      rules: rows.map((r) => ({
        id: r.id,
        field: r.field,
        op: r.op,
        value: r.value,
        categoryId: r.category_id,
        priority: r.priority,
        active: r.active,
      })),
    };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = RuleInput.parse(request.body);
    validateRule(input);
    await assertOwnCategory(app, a.householdId, input.categoryId);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO rules (household_id, field, op, value, category_id, priority, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [a.householdId, input.field, input.op, input.value, input.categoryId, input.priority, input.active],
    );
    const id = rows[0]?.id as string;
    await audit(pool, request, "rule.create", "rule", id);
    return reply.status(201).send({ id });
  });

  app.put<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const input = RuleInput.parse(request.body);
    validateRule(input);
    await assertOwnCategory(app, a.householdId, input.categoryId);
    const res = await pool.query(
      `UPDATE rules SET field=$1, op=$2, value=$3, category_id=$4, priority=$5, active=$6
        WHERE id=$7 AND household_id=$8`,
      [input.field, input.op, input.value, input.categoryId, input.priority, input.active, id, a.householdId],
    );
    if (res.rowCount === 0) throw notFound("Rule not found");
    await audit(pool, request, "rule.update", "rule", id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const res = await pool.query("DELETE FROM rules WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (res.rowCount === 0) throw notFound("Rule not found");
    await audit(pool, request, "rule.delete", "rule", id);
    return { ok: true };
  });
}
