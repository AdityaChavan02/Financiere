/**
 * Boards (a whiteboard for ideas and flowcharts that can point at real records) and per-person
 * preferences such as the dashboard layout.
 *
 * A board document is validated and size-capped here, because the canvas is rendered from it: node types are
 * an allowlist and any link must be an in-app path, so a stored board can never carry a script URL.
 * Saves carry the version they were based on; a stale save is refused with 409 instead of overwriting.
 */
import { Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { conflict, notFound } from "../errors.js";

const MAX_DOC_BYTES = 900_000;
const Text = z.string().max(4000);

const InAppPath = z
  .string()
  .max(300)
  .refine(
    (s) => s.startsWith("/") && !s.startsWith("//") && !/[\s\\]/.test(s),
    "Links must stay inside the app",
  );

const NodeData = z
  .object({
    label: Text.optional(),
    text: Text.optional(),
    color: z.string().max(20).optional(),
    shape: z.enum(["process", "decision", "terminator", "note"]).optional(),
    entityType: z.string().max(30).optional(),
    entityId: z.string().max(64).optional(),
    title: Text.optional(),
    subtitle: Text.optional(),
    amountMinor: z
      .string()
      .regex(/^-?\d{1,16}$/)
      .optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    /** the day the amount was copied from the record, so a card never shows an old figure as if it were live (P-092) */
    amountOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    link: InAppPath.optional(),
  })
  .strict();

const BoardNode = z
  .object({
    id: z.string().min(1).max(64),
    type: z.enum(["sticky", "text", "shape", "entity"]),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }),
    width: z.number().finite().min(20).max(2000).optional(),
    height: z.number().finite().min(20).max(2000).optional(),
    data: NodeData,
  })
  .strict();

const BoardEdge = z
  .object({
    id: z.string().min(1).max(80),
    source: z.string().min(1).max(64),
    target: z.string().min(1).max(64),
    label: z.string().max(200).optional(),
    animated: z.boolean().optional(),
  })
  .strict();

export const BoardDoc = z
  .object({
    nodes: z.array(BoardNode).max(500),
    edges: z.array(BoardEdge).max(1000),
    viewport: z
      .object({ x: z.number().finite(), y: z.number().finite(), zoom: z.number().finite().min(0.05).max(4) })
      .optional(),
  })
  .strict()
  .refine((d) => JSON.stringify(d).length <= MAX_DOC_BYTES, "This board is too large");

const PrefKey = z.enum(["dashboard.layout", "terms", "plan.assumptions", "plan.horizon"]);

export async function boardRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  // ---------------------------------------------------------------- boards
  app.get("/api/boards", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT id, title, version, updated_at::text AS "updatedAt",
              jsonb_array_length(doc->'nodes') AS "nodeCount"
         FROM boards WHERE household_id = $1 ORDER BY updated_at DESC`,
      [a.householdId],
    );
    return { boards: rows };
  });

  app.post("/api/boards", async (request, reply) => {
    const a = requireWriter(request);
    const b = z
      .object({ title: z.string().trim().min(1).max(120).default("Untitled board") })
      .parse(request.body);
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO boards (household_id, title, created_by) VALUES ($1, $2, $3) RETURNING id",
      [a.householdId, b.title, a.userId],
    );
    await audit(pool, request, "board.create", "board", rows[0]?.id ?? "");
    return reply.code(201).send({ id: rows[0]?.id });
  });

  app.get<{ Params: { id: string } }>("/api/boards/:id", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const { rows } = await pool.query(
      `SELECT id, title, version, doc, updated_at::text AS "updatedAt"
         FROM boards WHERE id = $1 AND household_id = $2`,
      [id, a.householdId],
    );
    if (!rows[0]) throw notFound("That board");
    return rows[0];
  });

  app.put<{ Params: { id: string } }>("/api/boards/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const b = z
      .object({
        baseVersion: z.number().int().min(1),
        title: z.string().trim().min(1).max(120).optional(),
        doc: BoardDoc.optional(),
      })
      .parse(request.body);
    const { rows } = await pool.query<{ version: number }>(
      `UPDATE boards SET
          title = COALESCE($4, title),
          doc = COALESCE($5::jsonb, doc),
          version = version + 1,
          updated_at = now()
        WHERE id = $1 AND household_id = $2 AND version = $3
        RETURNING version`,
      [id, a.householdId, b.baseVersion, b.title ?? null, b.doc ? JSON.stringify(b.doc) : null],
    );
    if (!rows[0]) {
      const exists = await pool.query("SELECT 1 FROM boards WHERE id = $1 AND household_id = $2", [
        id,
        a.householdId,
      ]);
      if (!exists.rowCount) throw notFound("That board");
      throw conflict("Someone else changed this board. Reload to see their changes.");
    }
    return { version: rows[0].version };
  });

  app.delete<{ Params: { id: string } }>("/api/boards/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const { rowCount } = await pool.query("DELETE FROM boards WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!rowCount) throw notFound("That board");
    await audit(pool, request, "board.delete", "board", id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- preferences (per person)
  app.get<{ Params: { key: string } }>("/api/preferences/:key", async (request) => {
    const a = requireAuth(request);
    const key = PrefKey.parse(request.params.key);
    const { rows } = await pool.query<{ value: unknown }>(
      "SELECT value FROM user_preferences WHERE user_id = $1 AND key = $2",
      [a.userId, key],
    );
    return { value: rows[0]?.value ?? null };
  });

  app.put<{ Params: { key: string } }>("/api/preferences/:key", async (request) => {
    const a = requireAuth(request);
    const key = PrefKey.parse(request.params.key);
    const { value } = z
      .object({ value: z.unknown().refine((v) => JSON.stringify(v ?? null).length <= 20_000, "Too large") })
      .parse(request.body);
    await pool.query(
      `INSERT INTO user_preferences (user_id, key, value) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [a.userId, key, JSON.stringify(value ?? null)],
    );
    return { ok: true };
  });

  app.delete<{ Params: { key: string } }>("/api/preferences/:key", async (request) => {
    const a = requireAuth(request);
    const key = PrefKey.parse(request.params.key);
    await pool.query("DELETE FROM user_preferences WHERE user_id = $1 AND key = $2", [a.userId, key]);
    return { ok: true };
  });
}
