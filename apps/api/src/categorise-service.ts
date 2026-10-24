/**
 * Categorising statement lines for a household: what it chose before for the same payee, its own rules, the built-in
 * Indian merchant dictionary, then the household's own model (learned from its categorised history, sure-only).
 * Built-in categories the household does not have yet are created when first needed (parents included), by their
 * stable key, never duplicated. The import path calls `categoriseRows`.
 */
import {
  CATEGORY_CATALOGUE,
  type CatalogueKind,
  type CatalogueNode,
  catalogueKeyAliases,
  categoriseNarration,
  describeNarration,
  guessCategory,
  type HouseholdModel,
  type ModelExample,
  type NarrationInfo,
  recurringPayees,
  trainHouseholdModel,
} from "@financer/core";
import type { Queryable } from "./db.js";
import { merchantFingerprint } from "./merchant-hints.js";
import { loadRules, pickCategory } from "./rules-service.js";

type Rules = Awaited<ReturnType<typeof loadRules>>;

/** How a category was chosen. */
export type CategoryProvenance = "learned" | "rule" | "dictionary" | "model" | "keyword";

/** The value stored in transactions.categorized_by: "user" is a choice made on that very transaction, "learned" one carried over from the person's earlier correction of the same payee. */
export function toCategorizedBy(
  p: CategoryProvenance | null,
): "" | "learned" | "rule" | "dictionary" | "keyword" | "model" {
  return p ?? "";
}

/** How many of the household's most recent categorised lines the model learns from. */
const MODEL_HISTORY = 5000;

/**
 * The household's own model, trained on its categorised history. Each line is a training example labelled with the
 * category it was given. A payee that pays about monthly is marked recurring (plan v3, A6).
 */
export async function householdModelFor(
  db: Queryable,
  householdId: string,
): Promise<{ model: HouseholdModel; recurring: Set<string> }> {
  const { rows } = await db.query<{ payee: string; memo: string; amount: string; category_id: string; posted_on: string }>(
    `SELECT payee, memo, amount_minor::text AS amount, category_id, posted_on::text AS posted_on
       FROM transactions
      WHERE household_id = $1 AND category_id IS NOT NULL AND amount_minor <> 0
      ORDER BY posted_on DESC
      LIMIT $2`,
    [householdId, MODEL_HISTORY],
  );
  const payeeKey = (payee: string) => describeNarration(payee).merchantKey || payee.toLowerCase();
  const recurring = recurringPayees(rows.map((r) => ({ payee: payeeKey(r.payee), postedOn: r.posted_on })));
  const examples: ModelExample[] = rows.map((r) => ({
    text: `${r.payee} ${r.memo}`.trim(),
    amountMinor: BigInt(r.amount),
    categoryId: r.category_id,
    recurring: recurring.has(payeeKey(r.payee)),
  }));
  return { model: trainHouseholdModel(examples), recurring };
}

/** Whether money in one direction may sit under a category of this kind (transfers fit either way). */
function kindFitsAmount(kind: CatalogueKind | undefined, amountMinor: bigint): boolean {
  if (kind === undefined) return false;
  return kind === "transfer" || (amountMinor > 0n ? kind === "income" : kind === "expense");
}

export interface LineToCategorise {
  /** the bank's full line (payee and memo together are fine) */
  narration: string;
  /** the payee as stored, for the household's rules (defaults to the narration) */
  payee?: string;
  memo?: string;
  amountMinor: bigint;
  postedOn?: string;
  accountId?: string;
}

export interface Categorised {
  categoryId: string | null;
  provenance: CategoryProvenance | null;
  /** one plain sentence for the person */
  why: string;
  /** the same for every bank that writes this payee ("" if the line names nobody) */
  merchantKey: string;
  info: NarrationInfo;
}

interface Cat {
  id: string;
  name: string;
  kind: CatalogueKind;
  parent_id: string | null;
  system_key: string | null;
}

/**
 * The key a learned choice is stored under. Keyed on the merchant (not the bank's wording), so telling the app once
 * that a payee is "Dining out" holds for every bank's way of writing it.
 */
export function learnedKey(merchantKey: string, secret: string): string | null {
  return merchantKey ? merchantFingerprint(`merchant ${merchantKey}`, secret) : null;
}

/** Remember the person's choice for this payee, across banks. Call it when they set or fix a category. */
export async function learnChoice(
  db: Queryable,
  userId: string,
  householdId: string,
  narration: string,
  categoryId: string,
  secret: string,
): Promise<boolean> {
  const key = learnedKey(describeNarration(narration).merchantKey, secret);
  if (!key) return false;
  await db.query(
    `INSERT INTO user_category_hints (user_id, household_id, descriptor_hash, category_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, descriptor_hash) DO UPDATE SET category_id = EXCLUDED.category_id, updated_at = now()`,
    [userId, householdId, key, categoryId],
  );
  return true;
}

const NODE_BY_KEY = new Map(CATEGORY_CATALOGUE.map((n) => [n.key, n]));
const ROOT = "00000000-0000-0000-0000-000000000000";

/** The household's id for each built-in category it needs, creating what is missing (top of the tree first). */
async function ensureCategories(
  db: Queryable,
  householdId: string,
  existing: readonly Cat[],
  names: readonly string[],
): Promise<Map<string, string>> {
  const byKey = new Map(existing.filter((c) => c.system_key).map((c) => [c.system_key as string, c]));
  // a category the person merged away keeps pointing at the one it became, so it is not made again
  const merged = await db.query<{ system_key: string; category_id: string }>(
    "SELECT system_key, category_id FROM category_key_aliases WHERE household_id = $1",
    [householdId],
  );
  for (const m of merged.rows) {
    const target = existing.find((c) => c.id === m.category_id);
    if (target && !byKey.has(m.system_key)) byKey.set(m.system_key, target);
  }
  const bySibling = new Map(existing.map((c) => [`${c.parent_id ?? "root"}|${c.name.toLowerCase()}`, c]));
  const idByKey = new Map<string, string>();

  async function resolve(node: CatalogueNode): Promise<string | null> {
    const cached = idByKey.get(node.key);
    if (cached) return cached;
    const known =
      byKey.get(node.key) ??
      catalogueKeyAliases(node.key)
        .map((old) => byKey.get(old))
        .find(Boolean);
    if (known) {
      idByKey.set(node.key, known.id);
      return known.id;
    }
    const parent = node.parentKey ? NODE_BY_KEY.get(node.parentKey) : undefined;
    const parentId = parent ? await resolve(parent) : null;
    if (parent && !parentId) return null;
    const sibling = bySibling.get(`${parentId ?? "root"}|${node.name.toLowerCase()}`);
    if (sibling) {
      // a category the household already had (an older flat default): adopt it, as applying the whole tree does
      if (!sibling.system_key)
        await db.query(
          "UPDATE categories SET system_key = $1 WHERE id = $2 AND household_id = $3 AND system_key IS NULL",
          [node.key, sibling.id, householdId],
        );
      idByKey.set(node.key, sibling.id);
      return sibling.id;
    }
    const ins = await db.query<{ id: string }>(
      `INSERT INTO categories (household_id, name, kind, parent_id, color, icon, system_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
      [householdId, node.name, node.kind, parentId, node.color, node.icon, node.key],
    );
    let id = ins.rows[0]?.id;
    if (!id) {
      // someone else created it a moment ago: read it
      const r = await db.query<{ id: string }>(
        `SELECT id FROM categories WHERE household_id = $1
            AND (system_key = $2 OR (COALESCE(parent_id, $3::uuid) = COALESCE($4::uuid, $3::uuid) AND lower(name) = lower($5)))
          LIMIT 1`,
        [householdId, node.key, ROOT, parentId, node.name],
      );
      id = r.rows[0]?.id;
    }
    if (id) idByKey.set(node.key, id);
    return id ?? null;
  }

  const out = new Map<string, string>();
  for (const name of names) {
    const node = CATEGORY_CATALOGUE.find((n) => n.name === name);
    const id = node ? await resolve(node) : null;
    if (id) out.set(name, id);
  }
  return out;
}

/** The household's category for a built-in name ("Groceries"), created with its parents if it is not there yet. */
export async function categoryIdForCatalogueName(
  db: Queryable,
  householdId: string,
  name: string,
): Promise<string | null> {
  const cats = await db.query<Cat>(
    "SELECT id, name, kind, parent_id, system_key FROM categories WHERE household_id = $1",
    [householdId],
  );
  return (await ensureCategories(db, householdId, cats.rows, [name])).get(name) ?? null;
}

/**
 * A category for each line, or null where nothing can honestly be said. Never changes a transaction itself: the
 * caller stores `categoryId` and `toCategorizedBy(provenance)`.
 */
export async function categoriseRows(
  db: Queryable,
  householdId: string,
  userId: string,
  lines: readonly LineToCategorise[],
  opts: { hintSecret: string; rules?: Rules },
): Promise<Categorised[]> {
  if (lines.length === 0) return [];
  const [cats, hintRows, rules, learnedModel] = await Promise.all([
    db.query<Cat>("SELECT id, name, kind, parent_id, system_key FROM categories WHERE household_id = $1", [
      householdId,
    ]),
    db.query<{ descriptor_hash: string; category_id: string }>(
      "SELECT descriptor_hash, category_id FROM user_category_hints WHERE user_id = $1 AND household_id = $2",
      [userId, householdId],
    ),
    opts.rules ? Promise.resolve(opts.rules) : loadRules(db, householdId),
    householdModelFor(db, householdId),
  ]);
  const kindOf = new Map(cats.rows.map((c) => [c.id, c.kind]));
  const { model, recurring } = learnedModel;
  // a hint pointing at a category this household does not have (deleted, or from another household) is not used
  const hints = new Map(
    hintRows.rows.filter((h) => kindOf.has(h.category_id)).map((h) => [h.descriptor_hash, h.category_id]),
  );

  const results = lines.map((line) => {
    const legacy = merchantFingerprint(line.narration, opts.hintSecret);
    return categoriseNarration(line.narration, line.amountMinor, {
      learned: (merchantKey) => {
        const key = learnedKey(merchantKey, opts.hintSecret);
        return (key ? hints.get(key) : undefined) ?? (legacy ? hints.get(legacy) : undefined);
      },
      rule: ({ narration }) =>
        pickCategory(rules, line.payee ?? narration, line.memo ?? "", line.amountMinor, {
          postedOn: line.postedOn,
          accountId: line.accountId,
        }),
      kindOf: (id) => kindOf.get(id),
      // the household's own history, only when it is sure: a payee it has not been told about but whose words it knows
      model: ({ narration, amountMinor, info }) => {
        const guess = guessCategory(
          model,
          { text: narration, amountMinor, recurring: recurring.has(info.merchantKey) },
          (id) => kindFitsAmount(kindOf.get(id), amountMinor),
        );
        return guess ? { categoryId: guess.categoryId, confidence: guess.confidence } : null;
      },
    });
  });

  const needed = [...new Set(results.map((r) => r.categoryName).filter((n): n is string => n !== null))];
  const ids =
    needed.length > 0
      ? await ensureCategories(db, householdId, cats.rows, needed)
      : new Map<string, string>();

  return results.map((r) => {
    const categoryId = r.categoryId ?? (r.categoryName ? (ids.get(r.categoryName) ?? null) : null);
    return {
      categoryId,
      provenance: categoryId && r.source !== "none" ? r.source : null,
      why: r.why,
      merchantKey: r.info.merchantKey,
      info: r.info,
    };
  });
}
