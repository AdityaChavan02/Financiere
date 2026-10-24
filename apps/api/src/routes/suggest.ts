/**
 * "What category and tags fit this?" for a payee or narration.
 *
 * Three sources, in order of trust: what this household has done before with the same payee (a count it can see),
 * the built-in Indian merchant dictionary, then the category tree's own keywords. Every suggestion says why it was
 * made. Nothing is applied here.
 */
import { catalogueNodeByName, categoriseNarration, cleanPayee, suggestFromText } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";

const Query = z.object({
  payee: z.string().trim().max(200).default(""),
  memo: z.string().trim().max(300).default(""),
  /** signed minor units, when the screen knows them: money out is negative */
  amount: z
    .string()
    .regex(/^-?\d{1,15}$/)
    .optional(),
});

interface Cat {
  id: string;
  name: string;
  parent_id: string | null;
  system_key: string | null;
}

export async function suggestRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/api/suggest", async (request) => {
    const a = requireAuth(request);
    const q = Query.parse(request.query);
    const text = `${q.payee} ${q.memo}`.trim();
    if (text.length < 2) return { categories: [], tags: [] };
    const clean = cleanPayee(q.payee || q.memo);
    const like = clean.length >= 3 ? `%${clean.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;

    const [cats, history, tagRows] = await Promise.all([
      pool.query<Cat>("SELECT id, name, parent_id, system_key FROM categories WHERE household_id = $1", [
        a.householdId,
      ]),
      pool.query<{ category_id: string; n: string }>(
        `SELECT category_id, count(*)::text AS n FROM transactions t
          WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))) AND t.category_id IS NOT NULL
            AND (lower(t.payee) = lower($3) OR ($4::text IS NOT NULL AND t.payee ILIKE $4))
          GROUP BY category_id ORDER BY count(*) DESC LIMIT 3`,
        [a.householdId, a.userId, q.payee, like],
      ),
      pool.query<{ id: string; name: string; n: string }>(
        `SELECT g.id, g.name, count(*)::text AS n
           FROM transactions t
           JOIN transaction_tags tt ON tt.transaction_id = t.id
           JOIN tags g ON g.id = tt.tag_id
          WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
            AND (lower(t.payee) = lower($3) OR ($4::text IS NOT NULL AND t.payee ILIKE $4))
          GROUP BY g.id, g.name ORDER BY count(*) DESC LIMIT 3`,
        [a.householdId, a.userId, q.payee, like],
      ),
    ]);

    const byId = new Map(cats.rows.map((c) => [c.id, c]));
    const byKey = new Map(cats.rows.filter((c) => c.system_key).map((c) => [c.system_key as string, c]));
    const pathOf = (id: string): string => {
      const parts: string[] = [];
      let cur = byId.get(id);
      for (let i = 0; cur && i < 8; i++) {
        parts.unshift(cur.name);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
      return parts.join(" > ");
    };

    const out: { id: string; path: string; name: string; reason: string }[] = [];
    const seen = new Set<string>();
    for (const h of history.rows) {
      const c = byId.get(h.category_id);
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      const n = Number(h.n);
      out.push({
        id: c.id,
        name: c.name,
        path: pathOf(c.id),
        reason: `You put ${clean || "this payee"} here ${n} time${n === 1 ? "" : "s"} before`,
      });
    }
    // the built-in dictionary of Indian merchants and statement words (both directions when the screen has no amount)
    for (const sign of q.amount ? [BigInt(q.amount)] : [-1n, 1n]) {
      const found = categoriseNarration(text, sign);
      const node = found.categoryName ? catalogueNodeByName(found.categoryName) : undefined;
      const c = node
        ? (byKey.get(node.key) ?? cats.rows.find((x) => x.name.toLowerCase() === node.name.toLowerCase()))
        : undefined;
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({ id: c.id, name: c.name, path: pathOf(c.id), reason: found.why });
    }
    for (const node of suggestFromText(text, 4)) {
      const c =
        byKey.get(node.key) ?? cats.rows.find((x) => x.name.toLowerCase() === node.name.toLowerCase());
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({
        id: c.id,
        name: c.name,
        path: pathOf(c.id),
        reason: "Matches the words in the description",
      });
    }

    return {
      payee: clean,
      categories: out.slice(0, 5),
      tags: tagRows.rows.map((t) => ({
        id: t.id,
        name: t.name,
        reason: `Used ${t.n} time${t.n === "1" ? "" : "s"} with this payee`,
      })),
    };
  });
}
