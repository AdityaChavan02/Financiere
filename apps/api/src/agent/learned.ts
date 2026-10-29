/**
 * What Warren has learned from this household (prompt A4): sentences the person confirmed the meaning of. They are kept sealed
 * on this computer, matched by closeness of meaning (the same sentence encoder), and win over the shipped model only when
 * they are very close, so a stray tap can never change what unrelated sentences mean.
 */
import type { Queryable } from "../db.js";
import type { FieldCipher } from "../security.js";
import type { IntentModel } from "./intent-model.js";

const CONTEXT = "intent_example";
/** How alike two sentences must be (cosine of their vectors) for a learned one to decide. */
export const LEARNED_MATCH = 0.93;
const MAX_EXAMPLES = 400;

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

export interface Learned {
  id: string;
  text: string;
  intent: string;
  createdAt: string;
}

export async function saveExample(
  db: Queryable,
  cipher: FieldCipher,
  a: { householdId: string; userId: string; text: string; intent: string },
): Promise<void> {
  const text = a.text.trim().slice(0, 300);
  if (text.length < 3) return;
  const hash = cipher.fingerprint(norm(text), CONTEXT);
  await db.query(
    `INSERT INTO household_intent_examples (household_id, user_id, text_enc, text_hash, intent)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (household_id, text_hash) DO UPDATE SET intent = EXCLUDED.intent, created_at = now()`,
    [a.householdId, a.userId, cipher.encrypt(text, CONTEXT), hash, a.intent],
  );
  // keep the newest few hundred: this is a household's habits, not a corpus
  await db.query(
    `DELETE FROM household_intent_examples WHERE household_id = $1 AND id NOT IN (
       SELECT id FROM household_intent_examples WHERE household_id = $1 ORDER BY created_at DESC LIMIT ${MAX_EXAMPLES})`,
    [a.householdId],
  );
}

export async function listExamples(db: Queryable, cipher: FieldCipher, householdId: string): Promise<Learned[]> {
  const { rows } = await db.query<{ id: string; text_enc: string; intent: string; created_at: string }>(
    "SELECT id, text_enc, intent, created_at::text FROM household_intent_examples WHERE household_id = $1 ORDER BY created_at DESC LIMIT $2",
    [householdId, MAX_EXAMPLES],
  );
  const out: Learned[] = [];
  for (const r of rows) {
    try {
      out.push({ id: r.id, text: cipher.decrypt(r.text_enc, CONTEXT), intent: r.intent, createdAt: r.created_at });
    } catch {
      /* sealed under another key (a restored backup): cannot be read here, so it is skipped */
    }
  }
  return out;
}

const vectors = new Map<string, number[]>(); // sentence vectors by id, for this process only

const cosine = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    s += (a[i] as number) * (b[i] as number);
    na += (a[i] as number) ** 2;
    nb += (b[i] as number) ** 2;
  }
  return na && nb ? s / Math.sqrt(na * nb) : 0;
};

/** The intent the household taught for a sentence like this one, or null. */
export async function matchLearned(model: IntentModel, examples: Learned[], text: string): Promise<string | null> {
  if (!examples.length || !model.embed) return null;
  const q = await model.embed(norm(text));
  let best: { s: number; intent: string } | null = null;
  for (const e of examples) {
    let v = vectors.get(e.id);
    if (!v) {
      v = Array.from(await model.embed(norm(e.text)));
      vectors.set(e.id, v);
    }
    const s = cosine(q, v);
    if (s >= LEARNED_MATCH && (!best || s > best.s)) best = { s, intent: e.intent };
  }
  return best?.intent ?? null;
}
