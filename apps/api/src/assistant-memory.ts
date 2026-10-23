import type { FastifyInstance } from "fastify";
import type { Embedder } from "./embeddings.js";
import { toVector } from "./embeddings.js";

type MemoryKind = "preference" | "goal" | "correction" | "context";
interface MemoryRow {
  id: string;
  kind: MemoryKind;
  content_cipher: string;
  embedding_model: string | null;
}

export function rankAssistantMemories<T extends { kind: MemoryKind; content: string }>(
  query: string,
  memories: T[],
): T[] {
  const terms = new Set(
    (query.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((x) => !STOP_WORDS.has(x)),
  );
  return memories
    .map((memory) => {
      const contentTerms = new Set(memory.content.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
      const overlap = [...terms].filter((term) => contentTerms.has(term)).length;
      return { memory, score: overlap > 0 ? overlap + (memory.kind === "preference" ? 0.15 : 0) : 0 };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((entry) => entry.memory);
}

/** Retrieve only explicit memories owned by this user. Encrypted text is decrypted only in-process. */
export async function retrieveAssistantMemories(
  app: FastifyInstance,
  userId: string,
  householdId: string,
  query: string,
  embedder: Embedder | null,
  modelConsent: boolean,
): Promise<string[]> {
  const { rows } = await app.pool.query<MemoryRow>(
    `SELECT id, kind, content_cipher, embedding_model FROM assistant_memories
      WHERE user_id = $1 AND household_id = $2 ORDER BY updated_at DESC LIMIT 50`,
    [userId, householdId],
  );
  if (rows.length === 0) return [];
  const open = (row: MemoryRow) => ({
    id: row.id,
    kind: row.kind,
    content: app.cipher.decrypt(row.content_cipher, `assistant_memory.${row.id}`),
  });
  let ranked: ReturnType<typeof open>[] = [];
  if (embedder && modelConsent) {
    try {
      const [vector] = await embedder.embed([query]);
      if (vector) {
        const { rows: matches } = await app.pool.query<{ id: string; score: number }>(
          `SELECT id, 1 - (embedding <=> $4::vector) AS score FROM assistant_memories
            WHERE user_id = $1 AND household_id = $2 AND embedding_model = $3 AND embedding IS NOT NULL
            ORDER BY embedding <=> $4::vector LIMIT 20`,
          [userId, householdId, embedder.model, toVector(vector)],
        );
        const byId = new Map(rows.map((row) => [row.id, row]));
        ranked = matches
          .filter((match) => match.score >= 0.2)
          .slice(0, 6)
          .map((match) => byId.get(match.id))
          .filter((row): row is MemoryRow => !!row)
          .map(open);
      }
    } catch (err) {
      app.log.warn({ err }, "assistant memory semantic retrieval failed; using local keyword matching");
    }
  }
  if (ranked.length === 0) {
    ranked = rankAssistantMemories(query, rows.map(open));
  }
  if (ranked.length) {
    await app.pool.query("UPDATE assistant_memories SET last_used_at = now() WHERE id = ANY($1::uuid[])", [
      ranked.map((row) => row.id),
    ]);
  }
  return ranked.map((memory) => `[${memory.kind}] ${memory.content.slice(0, 1000)}`);
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "have",
  "will",
  "your",
  "you",
  "are",
  "was",
  "what",
  "when",
  "how",
  "does",
  "did",
  "about",
]);

/** Embedding consent can be revoked; clear derived vectors for that household immediately. */
export async function clearAssistantMemoryVectors(app: FastifyInstance, householdId: string): Promise<void> {
  await app.pool.query(
    "UPDATE assistant_memories SET embedding = NULL, embedding_model = NULL WHERE household_id = $1",
    [householdId],
  );
}
