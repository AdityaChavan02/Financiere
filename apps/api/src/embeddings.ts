/**
 * Semantic ("search by meaning") support on pgvector.
 *
 * Off unless an embedding model is configured. Text is embedded by an OpenAI-compatible `/embeddings` endpoint
 * (the same server as the assistant: Ollama, llama.cpp, vLLM or a hosted API). Vectors are 768 wide; a model of a
 * different size is refused rather than stored wrong. Embedding is a background job and never blocks a request.
 */
import { cleanPayee } from "@financer/core";
import type pg from "pg";
import type { JobHandler } from "./jobs.js";

export const EMBEDDING_DIMENSIONS = 768;

export interface Embedder {
  readonly model: string;
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export class HttpEmbedder implements Embedder {
  constructor(
    private readonly baseUrl: string,
    readonly model: string,
    private readonly apiKey = "",
  ) {}

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/embeddings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: signal ?? AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`The embedding model returned ${res.status}`);
    const data = (await res.json()) as { data?: { embedding: number[]; index?: number }[] };
    const rows = (data.data ?? []).slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (rows.length !== texts.length)
      throw new Error("The embedding model returned the wrong number of vectors");
    for (const r of rows)
      if (r.embedding.length !== EMBEDDING_DIMENSIONS)
        throw new Error(
          `The embedding model returns ${r.embedding.length} numbers per text; this app stores ${EMBEDDING_DIMENSIONS}`,
        );
    return rows.map((r) => r.embedding);
  }
}

export const toVector = (v: number[]) => `[${v.map((x) => (Number.isFinite(x) ? x : 0)).join(",")}]`;

/** What is embedded for a transaction: who, what for, and where it sits in the category tree. */
export function transactionText(r: {
  payee: string;
  memo: string;
  notes: string;
  category: string | null;
}): string {
  return [
    cleanPayee(r.payee),
    r.payee !== cleanPayee(r.payee) ? r.payee : "",
    r.memo,
    r.notes,
    r.category ?? "",
  ]
    .filter((s) => s && s.trim() !== "")
    .join(" | ")
    .slice(0, 500);
}

/** Embed transactions that have no vector yet, a batch at a time. Returns how many were done. */
export async function syncTransactionEmbeddings(
  pool: pg.Pool,
  embedder: Embedder,
  opts: { batch?: number; maxBatches?: number } = {},
): Promise<number> {
  const batch = opts.batch ?? 48;
  let done = 0;
  for (let i = 0; i < (opts.maxBatches ?? 20); i++) {
    const { rows } = await pool.query<{
      id: string;
      household_id: string;
      payee: string;
      memo: string;
      notes: string;
      category: string | null;
    }>(
      `SELECT t.id, t.household_id, t.payee, t.memo, t.notes, c.name AS category
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE NOT EXISTS (SELECT 1 FROM embeddings e
                           WHERE e.subject_type = 'transaction' AND e.subject_id = t.id AND e.model = $1)
          -- only households that agreed to let a language model see their records
          AND EXISTS (SELECT 1 FROM household_settings hs
                       WHERE hs.household_id = t.household_id AND (hs.settings->>'assistantUsesModel')::boolean)
        ORDER BY t.posted_on DESC LIMIT $2`,
      [embedder.model, batch],
    );
    if (rows.length === 0) break;
    const vectors = await embedder.embed(rows.map((r) => transactionText(r)));
    await pool.query(
      `INSERT INTO embeddings (household_id, subject_type, subject_id, model, embedding)
       SELECT h, 'transaction', s, $1, v::vector
         FROM unnest($2::uuid[], $3::uuid[], $4::text[]) AS t(h, s, v)
       ON CONFLICT (subject_type, subject_id, model) DO NOTHING`,
      [embedder.model, rows.map((r) => r.household_id), rows.map((r) => r.id), vectors.map(toVector)],
    );
    done += rows.length;
    if (rows.length < batch) break;
  }
  return done;
}

export function embeddingsSyncHandler(embedder: Embedder | null): JobHandler {
  return async (_job, pool) => {
    if (!embedder) return { skipped: "no embedding model configured" };
    const embedded = await syncTransactionEmbeddings(pool, embedder);
    // the next pass in an hour picks up what was added since
    const { enqueue } = await import("./jobs.js");
    await enqueue(
      pool,
      "embeddings.sync",
      {},
      { runAt: new Date(Date.now() + 3600_000), dedupeKey: "hourly" },
    );
    return { embedded };
  };
}
