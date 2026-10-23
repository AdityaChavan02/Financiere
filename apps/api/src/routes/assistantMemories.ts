import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireInteractive } from "../app.js";
import { audit } from "../audit.js";
import type { Embedder } from "../embeddings.js";
import { toVector } from "../embeddings.js";
import { notFound } from "../errors.js";

const Kind = z.enum(["preference", "goal", "correction", "context"]);
const Body = z.object({ kind: Kind, content: z.string().trim().min(3).max(1000) });

export function assistantMemoryRoutes(embedder: Embedder | null) {
  return async function routes(app: FastifyInstance): Promise<void> {
    app.get("/", async (request) => {
      const a = requireAuth(request);
      const { rows } = await app.pool.query<{
        id: string;
        kind: z.infer<typeof Kind>;
        content_cipher: string;
        created_at: Date;
        updated_at: Date;
        last_used_at: Date | null;
      }>(
        `SELECT id, kind, content_cipher, created_at, updated_at, last_used_at
           FROM assistant_memories WHERE user_id = $1 AND household_id = $2
          ORDER BY updated_at DESC LIMIT 50`,
        [a.userId, a.householdId],
      );
      return {
        memories: rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          content: app.cipher.decrypt(row.content_cipher, `assistant_memory.${row.id}`),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          lastUsedAt: row.last_used_at,
        })),
      };
    });

    app.post("/", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
      const a = requireInteractive(request);
      const body = Body.parse(request.body);
      const count = await app.pool.query<{ count: string }>(
        "SELECT count(*)::text FROM assistant_memories WHERE user_id = $1 AND household_id = $2",
        [a.userId, a.householdId],
      );
      if (Number(count.rows[0]?.count ?? 0) >= 50)
        return reply.status(409).send({
          error: {
            code: "memory_limit",
            message: "You can keep up to 50 assistant memories. Edit or remove one to add another.",
          },
        });
      const id = crypto.randomUUID();
      const cipher = app.cipher.encrypt(body.content, `assistant_memory.${id}`);
      let vector: string | null = null;
      let model: string | null = null;
      if (embedder && a.settings.assistantUsesModel) {
        try {
          const [embedding] = await embedder.embed([body.content]);
          if (embedding) {
            vector = toVector(embedding);
            model = embedder.model;
          }
        } catch (err) {
          request.log.warn({ err }, "assistant memory saved without semantic index");
        }
      }
      await app.pool.query(
        `INSERT INTO assistant_memories (id, household_id, user_id, kind, content_cipher, embedding, embedding_model)
         VALUES ($1,$2,$3,$4,$5,$6::vector,$7)`,
        [id, a.householdId, a.userId, body.kind, cipher, vector, model],
      );
      await audit(app.pool, request, "assistant_memory.create", "assistant_memory", id, { kind: body.kind });
      return reply.status(201).send({ memory: { id, kind: body.kind, content: body.content } });
    });

    app.patch<{ Params: { id: string } }>("/:id", async (request) => {
      const a = requireInteractive(request);
      const id = z.string().uuid().parse(request.params.id);
      const patch = z
        .object({ kind: Kind.optional(), content: z.string().trim().min(3).max(1000).optional() })
        .refine((value) => value.kind !== undefined || value.content !== undefined)
        .parse(request.body);
      const { rows } = await app.pool.query<{ kind: z.infer<typeof Kind>; content_cipher: string }>(
        "SELECT kind, content_cipher FROM assistant_memories WHERE id = $1 AND user_id = $2 AND household_id = $3",
        [id, a.userId, a.householdId],
      );
      const current = rows[0];
      if (!current) throw notFound("Assistant memory not found");
      const kind = patch.kind ?? current.kind;
      const content = patch.content ?? app.cipher.decrypt(current.content_cipher, `assistant_memory.${id}`);
      let vector: string | null = null;
      let model: string | null = null;
      if (embedder && a.settings.assistantUsesModel) {
        try {
          const [embedding] = await embedder.embed([content]);
          if (embedding) {
            vector = toVector(embedding);
            model = embedder.model;
          }
        } catch (err) {
          request.log.warn({ err }, "assistant memory updated without semantic index");
        }
      }
      await app.pool.query(
        `UPDATE assistant_memories SET kind = $4, content_cipher = $5, embedding = $6::vector,
           embedding_model = $7, updated_at = now() WHERE id = $1 AND user_id = $2 AND household_id = $3`,
        [
          id,
          a.userId,
          a.householdId,
          kind,
          app.cipher.encrypt(content, `assistant_memory.${id}`),
          vector,
          model,
        ],
      );
      await audit(app.pool, request, "assistant_memory.update", "assistant_memory", id, { kind });
      return { memory: { id, kind, content } };
    });

    app.delete<{ Params: { id: string } }>("/:id", async (request) => {
      const a = requireInteractive(request);
      const id = z.string().uuid().parse(request.params.id);
      const result = await app.pool.query(
        "DELETE FROM assistant_memories WHERE id = $1 AND user_id = $2 AND household_id = $3",
        [id, a.userId, a.householdId],
      );
      if (!result.rowCount) throw notFound("Assistant memory not found");
      await audit(app.pool, request, "assistant_memory.delete", "assistant_memory", id);
      return { ok: true };
    });
  };
}
