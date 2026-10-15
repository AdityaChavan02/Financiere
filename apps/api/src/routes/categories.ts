import { CategoryInput, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";

const CategoryPatch = CategoryInput.partial();

interface CategoryRow {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  color: string;
  icon: string;
  transaction_count: string;
}

export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query<CategoryRow>(
      `SELECT c.id, c.name, c.kind, c.parent_id, c.color, c.icon,
              (SELECT count(*) FROM transactions t
                WHERE t.category_id = c.id AND acct_visible(t.account_id, $2))::text AS transaction_count
         FROM categories c WHERE c.household_id = $1 ORDER BY c.kind, lower(c.name)`,
      [a.householdId, a.userId],
    );
    return {
      categories: rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        parentId: r.parent_id,
        color: r.color,
        icon: r.icon,
        transactionCount: Number(r.transaction_count),
      })),
    };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = CategoryInput.parse(request.body);
    if (input.parentId) await assertOwnCategory(app, a.householdId, input.parentId);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO categories (household_id, name, kind, parent_id, color, icon)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [a.householdId, input.name, input.kind, input.parentId, input.color, input.icon],
    );
    const id = rows[0]?.id as string;
    await audit(pool, request, "category.create", "category", id);
    return reply.status(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const patch = CategoryPatch.parse(request.body);
    if (patch.parentId) {
      if (patch.parentId === id) throw badRequest("A category cannot be its own parent");
      await assertOwnCategory(app, a.householdId, patch.parentId);
    }
    const col: Record<string, string> = {
      name: "name",
      kind: "kind",
      parentId: "parent_id",
      color: "color",
      icon: "icon",
    };
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || !col[k]) continue;
      params.push(v);
      sets.push(`${col[k]} = $${params.length}`);
    }
    if (sets.length === 0) return { ok: true };
    params.push(id, a.householdId);
    const res = await pool.query(
      `UPDATE categories SET ${sets.join(", ")} WHERE id = $${params.length - 1} AND household_id = $${params.length}`,
      params,
    );
    if (res.rowCount === 0) throw notFound("Category not found");
    await audit(pool, request, "category.update", "category", id);
    return { ok: true };
  });

  /**
   * Delete a category. `moveTo` (optional) re-points its transactions, rules and budgets first;
   * without it, transactions become uncategorised and dependent rules/budgets are removed.
   */
  app.delete<{ Params: { id: string }; Querystring: { moveTo?: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const moveTo = request.query.moveTo ? z.string().uuid().parse(request.query.moveTo) : null;
    if (moveTo === id) throw badRequest("Choose a different category to move to");
    if (moveTo) await assertOwnCategory(app, a.householdId, moveTo);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (moveTo) {
        await client.query(
          "UPDATE transactions SET category_id = $1 WHERE category_id = $2 AND household_id = $3",
          [moveTo, id, a.householdId],
        );
        await client.query("UPDATE rules SET category_id = $1 WHERE category_id = $2 AND household_id = $3", [
          moveTo,
          id,
          a.householdId,
        ]);
      }
      const res = await client.query("DELETE FROM categories WHERE id = $1 AND household_id = $2", [
        id,
        a.householdId,
      ]);
      if (res.rowCount === 0) {
        await client.query("ROLLBACK");
        throw notFound("Category not found");
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    await audit(pool, request, "category.delete", "category", id, { moveTo });
    return { ok: true };
  });
}

export async function assertOwnCategory(
  app: FastifyInstance,
  householdId: string,
  id: string,
): Promise<void> {
  const { rowCount } = await app.pool.query("SELECT 1 FROM categories WHERE id = $1 AND household_id = $2", [
    id,
    householdId,
  ]);
  if (!rowCount) throw badRequest("That category does not exist");
}
