/**
 * Applying the built-in category tree to a household. Idempotent: a category the household already has (by its
 * stable key, or by name under the same parent) is adopted, never duplicated, and nothing the person chose
 * (colour, icon, name) is overwritten.
 */
import { CATEGORY_CATALOGUE, catalogueKeyAliases, iconFor } from "@financer/core";
import type { Queryable } from "./db.js";

interface Existing {
  id: string;
  name: string;
  parent_id: string | null;
  system_key: string | null;
  icon: string;
}

export async function applyCatalogue(
  db: Queryable,
  householdId: string,
): Promise<{ added: number; adopted: number }> {
  const { rows } = await db.query<Existing>(
    "SELECT id, name, parent_id, system_key, icon FROM categories WHERE household_id = $1",
    [householdId],
  );
  const byKey = new Map<string, string>();
  const bySibling = new Map<string, Existing>();
  for (const r of rows) {
    if (r.system_key) byKey.set(r.system_key, r.id);
    bySibling.set(`${r.parent_id ?? "root"}|${r.name.toLowerCase()}`, r);
  }
  // a category the person merged away keeps pointing at the one it became, so it is not added back
  const merged = await db.query<{ system_key: string; category_id: string }>(
    "SELECT system_key, category_id FROM category_key_aliases WHERE household_id = $1",
    [householdId],
  );
  for (const m of merged.rows) if (!byKey.has(m.system_key)) byKey.set(m.system_key, m.category_id);

  let added = 0;
  let adopted = 0;
  const idByKey = new Map<string, string>(); // catalogue key -> category id (existing or new)
  const maxDepth = Math.max(...CATEGORY_CATALOGUE.map((n) => n.depth));

  for (let depth = 0; depth <= maxDepth; depth++) {
    const toInsert: {
      key: string;
      name: string;
      kind: string;
      parent: string | null;
      color: string;
      icon: string;
    }[] = [];
    const toKey: { id: string; key: string }[] = [];
    for (const n of CATALOGUE_AT(depth)) {
      const parentId = n.parentKey ? (idByKey.get(n.parentKey) ?? null) : null;
      if (n.parentKey && !parentId) continue; // parent could not be placed; skip rather than orphan
      const known =
        byKey.get(n.key) ??
        catalogueKeyAliases(n.key)
          .map((old) => byKey.get(old))
          .find(Boolean);
      if (known) {
        idByKey.set(n.key, known);
        continue;
      }
      const sibling = bySibling.get(`${parentId ?? "root"}|${n.name.toLowerCase()}`);
      if (sibling) {
        idByKey.set(n.key, sibling.id);
        if (!sibling.system_key) toKey.push({ id: sibling.id, key: n.key });
        adopted++;
        continue;
      }
      toInsert.push({
        key: n.key,
        name: n.name,
        kind: n.kind,
        parent: parentId,
        color: n.color,
        icon: n.icon,
      });
    }
    if (toKey.length > 0) {
      await db.query(
        `UPDATE categories c SET system_key = u.key
           FROM unnest($1::uuid[], $2::text[]) AS u(id, key)
          WHERE c.id = u.id AND c.household_id = $3`,
        [toKey.map((k) => k.id), toKey.map((k) => k.key), householdId],
      );
    }
    if (toInsert.length > 0) {
      const ins = await db.query<{ id: string; system_key: string }>(
        `INSERT INTO categories (household_id, name, kind, parent_id, color, icon, system_key)
         SELECT $1, name, kind, parent, color, icon, key
           FROM unnest($2::text[], $3::text[], $4::uuid[], $5::text[], $6::text[], $7::text[])
                AS t(name, kind, parent, color, icon, key)
         RETURNING id, system_key`,
        [
          householdId,
          toInsert.map((t) => t.name),
          toInsert.map((t) => t.kind),
          toInsert.map((t) => t.parent),
          toInsert.map((t) => t.color),
          toInsert.map((t) => t.icon),
          toInsert.map((t) => t.key),
        ],
      );
      for (const r of ins.rows) idByKey.set(r.system_key, r.id);
      added += ins.rows.length;
    }
  }
  await backfillIcons(db, householdId);
  return { added, adopted };
}

function CATALOGUE_AT(depth: number) {
  return CATEGORY_CATALOGUE.filter((n) => n.depth === depth);
}

/** Categories still on the placeholder icon get one chosen from their name. People's own choices are untouched. */
export async function backfillIcons(db: Queryable, householdId?: string): Promise<number> {
  const { rows } = await db.query<{ id: string; name: string; kind: string }>(
    `SELECT id, name, kind FROM categories WHERE icon = 'tag' ${householdId ? "AND household_id = $1" : ""}`,
    householdId ? [householdId] : [],
  );
  const targets = rows
    .map((r) => ({ id: r.id, icon: iconFor(r.name, r.kind as "income" | "expense" | "transfer") }))
    .filter((t) => t.icon !== "tag");
  if (targets.length === 0) return 0;
  await db.query(
    `UPDATE categories c SET icon = u.icon FROM unnest($1::uuid[], $2::text[]) AS u(id, icon)
      WHERE c.id = u.id AND c.icon = 'tag'`,
    [targets.map((t) => t.id), targets.map((t) => t.icon)],
  );
  return targets.length;
}
