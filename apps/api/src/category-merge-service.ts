/**
 * Merging one category into another: everything that used the first now uses the second, in one database
 * transaction, and the first is removed. Nothing is left pointing at a category that is gone.
 */
import type pg from "pg";
import type { Queryable } from "./db.js";
import { withTransaction } from "./db.js";

export interface MergeCounts {
  transactions: number;
  splits: number;
  rules: number;
  budgets: number;
  recurring: number;
  children: number;
}

interface Cat {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  system_key: string | null;
}

export type MergeProblem = "missing" | "same" | "kind" | "inside";

/** Why two categories cannot be merged, or null when they can. A category cannot be merged into one of its own children. */
export async function mergeProblem(
  db: Queryable,
  householdId: string,
  from: string,
  into: string,
): Promise<{ problem: MergeProblem | null; from?: Cat; into?: Cat }> {
  if (from === into) return { problem: "same" };
  const { rows } = await db.query<Cat>(
    "SELECT id, name, kind, parent_id, system_key FROM categories WHERE household_id = $1 AND id = ANY($2::uuid[])",
    [householdId, [from, into]],
  );
  const a = rows.find((r) => r.id === from);
  const b = rows.find((r) => r.id === into);
  if (!a || !b) return { problem: "missing" };
  if (a.kind !== b.kind) return { problem: "kind", from: a, into: b };
  const inside = await db.query(
    `WITH RECURSIVE sub AS (
       SELECT id FROM categories WHERE parent_id = $1 AND household_id = $3
       UNION ALL SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id WHERE c.household_id = $3)
     SELECT 1 FROM sub WHERE id = $2`,
    [from, into, householdId],
  );
  if (inside.rowCount) return { problem: "inside", from: a, into: b };
  return { problem: null, from: a, into: b };
}

const n = (r: { rows: { n: string }[] }) => Number(r.rows[0]?.n ?? 0);

/** What a merge would move, for the confirmation the person sees first. */
export async function mergeCounts(db: Queryable, householdId: string, from: string): Promise<MergeCounts> {
  const [tx, sp, ru, bu, re, ch] = await Promise.all([
    db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM transactions WHERE household_id = $1 AND category_id = $2",
      [householdId, from],
    ),
    db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id WHERE t.household_id = $1 AND s.category_id = $2",
      [householdId, from],
    ),
    db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM rules WHERE household_id = $1 AND (conditions::text LIKE '%' || $2 || '%' OR actions::text LIKE '%' || $2 || '%')",
      [householdId, from],
    ),
    db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM budgets WHERE household_id = $1 AND category_id = $2",
      [householdId, from],
    ),
    db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM recurring_series WHERE household_id = $1 AND category_id = $2",
      [householdId, from],
    ),
    db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM categories WHERE household_id = $1 AND parent_id = $2",
      [householdId, from],
    ),
  ]);
  return {
    transactions: n(tx),
    splits: n(sp),
    rules: n(ru),
    budgets: n(bu),
    recurring: n(re),
    children: n(ch),
  };
}

export async function mergeCategories(
  pool: pg.Pool,
  householdId: string,
  from: string,
  into: string,
): Promise<MergeCounts> {
  return withTransaction(pool, async (db) => {
    const counts = await mergeCounts(db, householdId, from);
    const params = [into, from, householdId];
    await db.query("UPDATE categories SET parent_id = $1 WHERE parent_id = $2 AND household_id = $3", params);
    await db.query(
      "UPDATE transactions SET category_id = $1 WHERE category_id = $2 AND household_id = $3",
      params,
    );
    await db.query(
      `UPDATE transaction_splits SET category_id = $1
        WHERE category_id = $2 AND transaction_id IN (SELECT id FROM transactions WHERE household_id = $3)`,
      params,
    );
    // rule bodies carry category ids as text inside JSON: ids are unique, so a text replace re-points them all
    await db.query(
      `UPDATE rules SET conditions = replace(conditions::text, $2, $1)::jsonb, actions = replace(actions::text, $2, $1)::jsonb
        WHERE household_id = $3 AND (conditions::text LIKE '%' || $2 || '%' OR actions::text LIKE '%' || $2 || '%')`,
      params,
    );
    await db.query(
      "UPDATE user_category_hints SET category_id = $1 WHERE category_id = $2 AND household_id = $3",
      params,
    );
    await db.query(
      "UPDATE recurring_series SET category_id = $1 WHERE category_id = $2 AND household_id = $3",
      params,
    );
    // a month budgeted in both: the amounts add up; otherwise the budget simply moves
    await db.query(
      `INSERT INTO budgets (household_id, month, category_id, amount_minor)
       SELECT household_id, month, $1, amount_minor FROM budgets WHERE household_id = $3 AND category_id = $2
       ON CONFLICT (household_id, month, category_id) DO UPDATE SET amount_minor = budgets.amount_minor + EXCLUDED.amount_minor`,
      params,
    );
    await db.query(
      `INSERT INTO budget_rollover (household_id, category_id, from_month)
       SELECT household_id, $1, from_month FROM budget_rollover WHERE household_id = $3 AND category_id = $2
       ON CONFLICT (household_id, category_id) DO UPDATE SET from_month = LEAST(budget_rollover.from_month, EXCLUDED.from_month)`,
      params,
    );
    // the built-in key of what is going away now means what it was merged into, so the tree never re-adds it
    await db.query(
      `INSERT INTO category_key_aliases (household_id, system_key, category_id)
       SELECT household_id, system_key, $1 FROM categories WHERE id = $2 AND household_id = $3 AND system_key IS NOT NULL
       ON CONFLICT (household_id, system_key) DO UPDATE SET category_id = EXCLUDED.category_id`,
      params,
    );
    await db.query(
      "UPDATE category_key_aliases SET category_id = $1 WHERE category_id = $2 AND household_id = $3",
      params,
    );
    await db.query("DELETE FROM categories WHERE id = $1 AND household_id = $2", [from, householdId]);
    return counts;
  });
}
