/**
 * Rules: "when a transaction looks like this, do that".
 *
 * Two ways in. The simple form (one field, one comparison, one category) stays supported so existing
 * clients keep working; it is stored as a one-condition, one-action rule. The full form carries a
 * condition tree and a list of actions. Both run through the same engine.
 */
import { type Action, type ConditionGroup, RuleInput, Uuid, validateRuleShape } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { loadEngineRules, previewDraftRule, runRules, shadowWarnings } from "../rules-service.js";
import { assertOwnCategory } from "./categories.js";

interface RuleRow {
  id: string;
  name: string;
  priority: number;
  active: boolean;
  conditions: ConditionGroup;
  actions: Action[];
  stop_processing: boolean;
  effective_date: string | null;
  review_note: string;
}

const FullInput = z.object({
  name: z.string().trim().max(100).default(""),
  conditions: z.custom<ConditionGroup>((v) => typeof v === "object" && v !== null),
  actions: z.array(z.custom<Action>((v) => typeof v === "object" && v !== null)),
  priority: z.number().int().min(0).max(10000).default(100),
  active: z.boolean().default(true),
  stopProcessing: z.boolean().default(false),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
});

function validateSimple(input: ReturnType<typeof RuleInput.parse>): void {
  if (input.field === "amount") {
    if (!/^\d{1,16}$/.test(input.value)) throw badRequest("Amount rules need a whole number of minor units");
    if (!["gt", "lt", "equals"].includes(input.op))
      throw badRequest("Amount rules use greater-than, less-than or equals");
  } else {
    if (["gt", "lt"].includes(input.op))
      throw badRequest("Text rules use has-the-word, contains, equals or starts-with");
  }
}

/** The one-line rule expressed in the engine's own terms. */
function fromSimple(input: ReturnType<typeof RuleInput.parse>): {
  conditions: ConditionGroup;
  actions: Action[];
} {
  const field = input.field === "payee" || input.field === "memo" ? input.field : "amount";
  const cond =
    field === "amount"
      ? {
          field: "amount" as const,
          op: input.op === "gt" ? ("gt" as const) : input.op === "lt" ? ("lt" as const) : ("equals" as const),
          value: input.value,
        }
      : { field, op: input.op as "has_word" | "contains" | "equals" | "starts_with", value: input.value };
  return {
    conditions: { match: "all", items: [cond] },
    actions: [{ type: "set_category", categoryId: input.categoryId }],
  };
}

export async function ruleRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  /** The one-line reading of a rule that is only one condition and one category, for clients that expect it. */
  function oneLine(r: RuleRow) {
    const only = r.conditions.items.length === 1 ? r.conditions.items[0] : undefined;
    if (!only || "items" in only || !["payee", "memo", "amount"].includes(only.field)) return null;
    return { field: only.field, op: only.op, value: "value" in only ? (only.value ?? null) : null };
  }

  const present = (r: RuleRow) => ({
    id: r.id,
    name: r.name,
    field: oneLine(r)?.field ?? null,
    op: oneLine(r)?.op ?? null,
    value: oneLine(r)?.value ?? null,
    categoryId:
      (r.actions.find((a) => a.type === "set_category") as { categoryId?: string } | undefined)?.categoryId ??
      null,
    reviewNote: r.review_note,
    priority: r.priority,
    active: r.active,
    conditions: r.conditions,
    actions: r.actions,
    stopProcessing: r.stop_processing,
    effectiveDate: r.effective_date,
  });

  const COLS = `id, name, priority, active, conditions, actions, stop_processing,
                to_char(effective_date,'YYYY-MM-DD') AS effective_date, review_note`;

  /** Every reference in a full rule must belong to this household. */
  async function assertRefs(householdId: string, conditions: ConditionGroup, actions: Action[]) {
    const ids = {
      category: new Set<string>(),
      merchant: new Set<string>(),
      tag: new Set<string>(),
      account: new Set<string>(),
    };
    const walk = (g: ConditionGroup) => {
      for (const i of g.items) {
        if ("items" in i) walk(i);
        else if (i.field in ids && i.value && i.value !== "none")
          ids[i.field as keyof typeof ids].add(i.value);
      }
    };
    walk(conditions);
    for (const a of actions) {
      if (a.type === "set_category") ids.category.add(a.categoryId);
      if (a.type === "set_merchant") ids.merchant.add(a.merchantId);
      if (a.type === "add_tags") for (const t of a.tagIds) ids.tag.add(t);
    }
    const check = async (table: string, set: Set<string>, label: string) => {
      const list = [...set];
      if (list.length === 0) return;
      const uuid = z.array(Uuid).safeParse(list);
      if (!uuid.success) throw badRequest(`That ${label} does not exist`);
      const { rows } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${table} WHERE household_id = $1 AND id = ANY($2::uuid[])`,
        [householdId, list],
      );
      if (Number(rows[0]?.n) !== list.length) throw badRequest(`That ${label} does not exist`);
    };
    await check("categories", ids.category, "category");
    await check("merchants", ids.merchant, "merchant");
    await check("tags", ids.tag, "tag");
    await check("accounts", ids.account, "account");
  }

  /** Plain sentences about rules hidden behind earlier ones: all of them, or just one rule's. */
  async function warningsFor(householdId: string, ruleId?: string): Promise<string[]> {
    const rules = await loadEngineRules(pool, householdId);
    return shadowWarnings(rules)
      .filter((w) => !ruleId || w.ruleId === ruleId)
      .map((w) => w.message);
  }

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query<RuleRow>(
      `SELECT ${COLS} FROM rules WHERE household_id = $1 ORDER BY priority, created_at, id`,
      [a.householdId],
    );
    return { rules: rows.map(present) };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const body = request.body as Record<string, unknown> | null;
    const isFull = !!body && typeof body === "object" && "conditions" in body;

    let name = "";
    let conditions: ConditionGroup;
    let actions: Action[];
    let priority = 100;
    let active = true;
    let stop = false;
    let effective: string | null = null;

    if (isFull) {
      const input = FullInput.parse(body);
      const problem = validateRuleShape(input.conditions, input.actions);
      if (problem) throw badRequest(problem);
      await assertRefs(a.householdId, input.conditions, input.actions);
      ({ name, conditions, actions, priority, active } = { ...input });
      stop = input.stopProcessing;
      effective = input.effectiveDate;
    } else {
      const simple = RuleInput.parse(body);
      validateSimple(simple);
      await assertOwnCategory(app, a.householdId, simple.categoryId);
      ({ conditions, actions } = fromSimple(simple));
      priority = simple.priority;
      active = simple.active;
    }

    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO rules (household_id, name, priority, active, conditions, actions, stop_processing, effective_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [
        a.householdId,
        name,
        priority,
        active,
        JSON.stringify(conditions),
        JSON.stringify(actions),
        stop,
        effective,
      ],
    );
    const id = rows[0]?.id as string;
    await audit(pool, request, "rule.create", "rule", id);
    return reply.status(201).send({ id, warnings: await warningsFor(a.householdId, id) });
  });

  app.put<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const body = request.body as Record<string, unknown> | null;
    const isFull = !!body && typeof body === "object" && "conditions" in body;
    let res: { rowCount: number | null };
    if (isFull) {
      const input = FullInput.parse(body);
      const problem = validateRuleShape(input.conditions, input.actions);
      if (problem) throw badRequest(problem);
      await assertRefs(a.householdId, input.conditions, input.actions);
      res = await pool.query(
        `UPDATE rules SET name=$1, priority=$2, active=$3, conditions=$4, actions=$5, stop_processing=$6,
                effective_date=$7, review_note=''
          WHERE id=$8 AND household_id=$9`,
        [
          input.name,
          input.priority,
          input.active,
          JSON.stringify(input.conditions),
          JSON.stringify(input.actions),
          input.stopProcessing,
          input.effectiveDate,
          id,
          a.householdId,
        ],
      );
    } else {
      const input = RuleInput.parse(body);
      validateSimple(input);
      await assertOwnCategory(app, a.householdId, input.categoryId);
      const { conditions, actions } = fromSimple(input);
      res = await pool.query(
        `UPDATE rules SET priority=$1, active=$2, conditions=$3, actions=$4, review_note=''
          WHERE id=$5 AND household_id=$6`,
        [
          input.priority,
          input.active,
          JSON.stringify(conditions),
          JSON.stringify(actions),
          id,
          a.householdId,
        ],
      );
    }
    if (res.rowCount === 0) throw notFound("Rule not found");
    await audit(pool, request, "rule.update", "rule", id);
    return { ok: true, warnings: await warningsFor(a.householdId, id) };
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

  /** Put the rules in a new order: the first one to set an attribute wins, so order is meaning. */
  app.put("/order", async (request) => {
    const a = requireWriter(request);
    const { ids } = z.object({ ids: z.array(Uuid).min(1).max(500) }).parse(request.body);
    await withTransaction(pool, async (db) => {
      const have = await db.query<{ id: string }>("SELECT id FROM rules WHERE household_id = $1", [
        a.householdId,
      ]);
      const set = new Set(have.rows.map((r) => r.id));
      if (ids.length !== set.size || ids.some((i) => !set.has(i)) || new Set(ids).size !== ids.length) {
        throw conflict("List every rule exactly once");
      }
      await db.query(
        `UPDATE rules SET priority = t.pos FROM unnest($1::uuid[], $2::int[]) AS t(id, pos)
          WHERE rules.id = t.id AND rules.household_id = $3`,
        [ids, ids.map((_, i) => (i + 1) * 10), a.householdId],
      );
    });
    await audit(pool, request, "rule.reorder", "rule", "");
    return { ok: true, warnings: await warningsFor(a.householdId) };
  });

  /**
   * What a rule being written would match among the transactions already there, before it is saved: how many, how
   * many it would change, and which OTHER payees it would also catch (so "amazon" is seen to catch "amazon prime" too).
   */
  app.post("/preview-draft", async (request) => {
    const a = requireAuth(request);
    const input = z
      .object({
        conditions: z.custom<ConditionGroup>((v) => typeof v === "object" && v !== null),
        actions: z.array(z.custom<Action>((v) => typeof v === "object" && v !== null)),
      })
      .parse(request.body);
    const problem = validateRuleShape(input.conditions, input.actions);
    if (problem) throw badRequest(problem);
    return previewDraftRule(pool, a.householdId, input.conditions, input.actions);
  });

  /** What a rule would change right now, without changing anything. */
  app.post<{ Params: { id: string } }>("/:id/preview", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const own = await pool.query("SELECT 1 FROM rules WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!own.rowCount) throw notFound("Rule not found");
    const s = await runRules(pool, a.householdId, { onlyRuleId: id, dryRun: true });
    const mine = s.perRule.get(id);
    return {
      matched: mine?.matched ?? 0,
      wouldChange: mine?.modified ?? 0,
      sample: s.sample,
    };
  });

  /** Apply one rule now to existing transactions. Hand-set values are kept unless `ignoreLocks`. */
  app.post<{ Params: { id: string } }>("/:id/run", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const body = z.object({ ignoreLocks: z.boolean().default(false) }).parse(request.body ?? {});
    const own = await pool.query("SELECT 1 FROM rules WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!own.rowCount) throw notFound("Rule not found");
    const s = await runRules(pool, a.householdId, {
      onlyRuleId: id,
      ignoreLocks: body.ignoreLocks,
      record: "manual",
    });
    await audit(pool, request, "rule.run", "rule", id, { modified: s.modified });
    const mine = s.perRule.get(id);
    return { matched: mine?.matched ?? 0, modified: mine?.modified ?? 0 };
  });

  /** Run every active rule, in order, over everything. */
  app.post("/run", async (request) => {
    const a = requireWriter(request);
    const body = z.object({ ignoreLocks: z.boolean().default(false) }).parse(request.body ?? {});
    const s = await runRules(pool, a.householdId, { ignoreLocks: body.ignoreLocks, record: "bulk" });
    await audit(pool, request, "rule.run_all", "rule", "", { modified: s.modified });
    return { processed: s.processed, modified: s.modified };
  });

  /** History of runs, newest first; optionally for one rule. */
  app.get("/runs", async (request) => {
    const a = requireAuth(request);
    const q = z
      .object({ ruleId: Uuid.optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(request.query);
    const { rows } = await pool.query(
      `SELECT id, rule_id AS "ruleId", rule_name AS "ruleName", execution, status, matched, modified, error,
              executed_at AS "executedAt"
         FROM rule_runs WHERE household_id = $1 ${q.ruleId ? "AND rule_id = $3" : ""}
        ORDER BY executed_at DESC LIMIT $2`,
      q.ruleId ? [a.householdId, q.limit, q.ruleId] : [a.householdId, q.limit],
    );
    return { runs: rows };
  });

  /** "Always categorise this payee like that": one rule from a payee, optionally applied to what exists. */
  app.post("/from-payee", async (request, reply) => {
    const a = requireWriter(request);
    const body = z
      .object({
        payee: z.string().trim().min(1).max(200),
        categoryId: Uuid,
        applyToExisting: z.boolean().default(false),
      })
      .parse(request.body);
    await assertOwnCategory(app, a.householdId, body.categoryId);
    const conditions: ConditionGroup = {
      match: "all",
      items: [{ field: "payee", op: "contains", value: body.payee }],
    };
    const actions: Action[] = [{ type: "set_category", categoryId: body.categoryId }];
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO rules (household_id, name, priority, active, conditions, actions)
       VALUES ($1,$2,100,true,$3,$4) RETURNING id`,
      [a.householdId, body.payee, JSON.stringify(conditions), JSON.stringify(actions)],
    );
    const id = rows[0]?.id as string;
    let modified = 0;
    if (body.applyToExisting) {
      const s = await runRules(pool, a.householdId, { onlyRuleId: id, record: "manual" });
      modified = s.perRule.get(id)?.modified ?? 0;
    }
    await audit(pool, request, "rule.create", "rule", id);
    return reply.status(201).send({ id, modified });
  });
}
