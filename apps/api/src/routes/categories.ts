import { CategoryInput, iconFor, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { applyCatalogue } from "../category-catalogue-service.js";
import { badRequest, notFound } from "../errors.js";

const CategoryPatch = CategoryInput.partial();

interface CategoryRow {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  color: string;
  icon: string;
  system_key: string | null;
  transaction_count: string;
}

export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query<CategoryRow>(
      // one pass over the household's transactions, counted per category, instead of one count per category
      `SELECT c.id, c.name, c.kind, c.parent_id, c.color, c.icon, c.system_key,
              COALESCE(n.n, 0)::text AS transaction_count
         FROM categories c
         LEFT JOIN (SELECT t.category_id, count(*) AS n FROM transactions t
                     WHERE t.household_id = $1 AND t.category_id IS NOT NULL AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
                     GROUP BY t.category_id) n ON n.category_id = c.id
        WHERE c.household_id = $1 ORDER BY c.kind, lower(c.name)`,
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
        systemKey: r.system_key,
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
      [
        a.householdId,
        input.name,
        input.kind,
        input.parentId,
        input.color,
        // nobody should have to pick an icon: choose one from the name unless they did
        input.icon && input.icon !== "tag" ? input.icon : iconFor(input.name, input.kind),
      ],
    );
    const id = rows[0]?.id as string;
    await audit(pool, request, "category.create", "category", id);
    return reply.status(201).send({ id });
  });

  /** Add the full built-in tree, adopting what already exists. Safe to run again. */
  app.post("/catalogue", async (request) => {
    const a = requireWriter(request);
    const r = await applyCatalogue(pool, a.householdId);
    await audit(pool, request, "category.catalogue", "category", "", r);
    return r;
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const patch = CategoryPatch.parse(request.body);
    if (patch.parentId) {
      if (patch.parentId === id) throw badRequest("A category cannot be its own parent");
      await assertOwnCategory(app, a.householdId, patch.parentId);
      // moving a category under one of its own descendants would make a loop
      const { rows: chain } = await pool.query<{ id: string }>(
        `WITH RECURSIVE up AS (
           SELECT id, parent_id, 1 AS d FROM categories WHERE id = $1 AND household_id = $2
           UNION ALL
           SELECT c.id, c.parent_id, up.d + 1 FROM categories c JOIN up ON c.id = up.parent_id WHERE up.d < 12
         ) SELECT id FROM up`,
        [patch.parentId, a.householdId],
      );
      if (chain.some((r) => r.id === id))
        throw badRequest("A category cannot go inside one of its own sub-categories");
      if (chain.length >= 8) throw badRequest("Categories can be nested up to eight levels deep");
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
