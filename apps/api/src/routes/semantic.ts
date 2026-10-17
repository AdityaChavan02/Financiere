/**
 * Search by meaning, and the status of the index behind it. When no embedding model is configured the status
 * says so plainly and the search endpoint returns an empty, explained result: nothing pretends to work.
 */
import { cleanPayee } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireRole } from "../app.js";
import { type Embedder, syncTransactionEmbeddings, toVector } from "../embeddings.js";

export function semanticRoutes(embedder: Embedder | null) {
  return async function routes(app: FastifyInstance): Promise<void> {
    const { pool } = app;

    app.get("/api/embeddings/status", async (request) => {
      const a = requireAuth(request);
      if (!embedder || !a.settings.assistantUsesModel)
        return { enabled: false, model: null, embedded: 0, total: 0 };
      const { rows } = await pool.query<{ total: string; embedded: string }>(
        `SELECT (SELECT count(*) FROM transactions WHERE household_id = $1)::text AS total,
                (SELECT count(*) FROM embeddings
                  WHERE household_id = $1 AND subject_type = 'transaction' AND model = $2)::text AS embedded`,
        [a.householdId, embedder.model],
      );
      return {
        enabled: true,
        model: embedder.model,
        embedded: Number(rows[0]?.embedded ?? 0),
        total: Number(rows[0]?.total ?? 0),
      };
    });

    /** Embed what is missing now, instead of waiting for the next scheduled run. */
    app.post("/api/embeddings/sync", async (request) => {
      const a = requireRole(request, "owner", "admin");
      if (!embedder || !a.settings.assistantUsesModel) return { enabled: false, embedded: 0 };
      return { enabled: true, embedded: await syncTransactionEmbeddings(pool, embedder, { maxBatches: 5 }) };
    });

    app.get("/api/search/semantic", async (request) => {
      const a = requireAuth(request);
      const { q } = z.object({ q: z.string().trim().min(2).max(200) }).parse(request.query);
      if (!embedder || !a.settings.assistantUsesModel) return { enabled: false, results: [] };
      const [vec] = await embedder.embed([q]);
      if (!vec) return { enabled: true, results: [] };
      const { rows } = await pool.query<{
        id: string;
        payee: string;
        memo: string;
        posted_on: string;
        amount_minor: string;
        currency: string;
        account: string;
        score: number;
      }>(
        `SELECT t.id, t.payee, t.memo, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text,
                trim(ac.currency) AS currency, ac.name AS account,
                1 - (e.embedding <=> $4::vector) AS score
           FROM embeddings e
           JOIN transactions t ON t.id = e.subject_id
           JOIN accounts ac ON ac.id = t.account_id
          WHERE e.household_id = $1 AND e.subject_type = 'transaction' AND e.model = $2
            AND ($3::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($3::uuid)))
          ORDER BY e.embedding <=> $4::vector
          LIMIT 8`,
        [a.householdId, embedder.model, a.userId, toVector(vec)],
      );
      return {
        enabled: true,
        results: rows
          .filter((r) => r.score >= 0.2)
          .map((r) => ({
            type: "transaction",
            id: r.id,
            title: cleanPayee(r.payee) || r.memo || "Transaction",
            subtitle: `${r.posted_on} · ${r.account}`,
            amountMinor: r.amount_minor,
            currency: r.currency,
            score: Math.round(r.score * 100) / 100,
            link: `/transactions?q=${encodeURIComponent(cleanPayee(r.payee) || r.payee)}`,
          })),
      };
    });
  };
}
