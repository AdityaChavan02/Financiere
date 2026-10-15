import { categorize, type Rule } from "@financer/core";
import type { Queryable } from "./db.js";

interface RuleRow {
  id: string;
  priority: number;
  active: boolean;
  field: Rule["field"];
  op: Rule["op"];
  value: string;
  category_id: string;
}

/** Active rules for a household in the shape the core engine expects. */
export async function loadRules(db: Queryable, householdId: string): Promise<Rule[]> {
  const { rows } = await db.query<RuleRow>(
    "SELECT id, priority, active, field, op, value, category_id FROM rules WHERE household_id = $1 AND active",
    [householdId],
  );
  return rows.map((r) => ({
    id: r.id,
    priority: r.priority,
    active: r.active,
    field: r.field,
    op: r.op,
    value: r.value,
    categoryId: r.category_id,
  }));
}

export function pickCategory(
  rules: readonly Rule[],
  payee: string,
  memo: string,
  amountMinor: bigint,
): string | null {
  return categorize(rules, { payee, memo, amountMinor })?.categoryId ?? null;
}

/**
 * Apply rules to every uncategorised, non-transfer transaction of a household.
 * Returns how many were categorised. Manual choices (categorized_by = 'user') are never touched.
 */
export async function applyRulesToUncategorized(db: Queryable, householdId: string): Promise<number> {
  const rules = await loadRules(db, householdId);
  if (rules.length === 0) return 0;
  const { rows } = await db.query<{ id: string; payee: string; memo: string; amount_minor: string }>(
    `SELECT id, payee, memo, amount_minor::text FROM transactions
      WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer AND NOT is_split AND NOT user_modified`,
    [householdId],
  );
  let changed = 0;
  const byCategory = new Map<string, string[]>();
  for (const r of rows) {
    const cat = pickCategory(rules, r.payee, r.memo, BigInt(r.amount_minor));
    if (!cat) continue;
    const list = byCategory.get(cat) ?? [];
    list.push(r.id);
    byCategory.set(cat, list);
  }
  for (const [categoryId, ids] of byCategory) {
    const res = await db.query(
      `UPDATE transactions SET category_id = $1, categorized_by = 'rule', updated_at = now()
        WHERE household_id = $2 AND id = ANY($3::uuid[])`,
      [categoryId, householdId, ids],
    );
    changed += res.rowCount ?? 0;
  }
  return changed;
}
