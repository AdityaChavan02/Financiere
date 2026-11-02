/**
 * What a question about the household's records needs, worked out in the database from ALL the matching payments: how many, how
 * much each way, the biggest and the latest, and a ranking by category or by payee. The assistant is only ever handed a shortened
 * copy of a long list, so adding up what it was handed would be wrong for a real household; this is computed here instead and
 * only the answer-sized result travels. Read-only, and limited to the accounts the person may see. Transfers and payments the
 * person excluded from their reports are not counted.
 */
import { cleanPayee } from "@financer/core";
import type { Queryable } from "./db.js";

export interface SummaryQuery {
  householdId: string;
  userId: string;
  accountId?: string;
  categoryId?: string;
  alsoQ?: string;
  uncategorised?: string;
  from?: string;
  to?: string;
  q?: string;
  direction: "out" | "in" | "any";
  group: "none" | "category" | "payee";
  top: number;
}

export interface SummaryRow {
  id: string;
  postedOn: string;
  payee: string;
  payeeClean: string;
  amountMinor: string;
  categoryId: string | null;
  accountId: string;
}

export interface Summary {
  count: number;
  outCount: number;
  inCount: number;
  /** minor units, positive numbers, as text */
  outMinor: string;
  inMinor: string;
  firstOn: string | null;
  lastOn: string | null;
  /** the rows in the direction asked: the largest, the smallest, the newest, and the oldest one */
  biggest: SummaryRow[];
  smallest: SummaryRow[];
  latest: SummaryRow[];
  earliest: SummaryRow | null;
  groups: { key: string; name: string; totalMinor: string; count: number }[];
}

export async function summariseTransactions(db: Queryable, a: SummaryQuery): Promise<Summary> {
  const where: string[] = [
    "t.household_id = $1",
    "($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))",
    "NOT t.is_transfer",
    "NOT t.excluded",
    // one-time purchases stay out of every average, budget and total on purpose (as on Home and in budgets)
    "t.kind <> 'one_time'",
    "t.amount_minor <> 0",
  ];
  const params: unknown[] = [a.householdId, a.userId];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (a.accountId) add("t.account_id = ?", a.accountId);
  if (a.uncategorised === "1") where.push("t.category_id IS NULL");
  const likesOf = (words: string) =>
    words
      .split("|")
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 6)
      .map((x) => `%${x.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  const textSql = (likes: string[]) => {
    params.push(likes);
    return `(t.payee ILIKE ANY($${params.length}::text[]) OR t.memo ILIKE ANY($${params.length}::text[]))`;
  };
  let categorySql: string | null = null;
  if (a.categoryId) {
    params.push(a.categoryId);
    // a category includes everything inside it
    categorySql = `t.category_id IN (WITH RECURSIVE sub AS (
         SELECT id FROM categories WHERE id = ANY(string_to_array($${params.length}, ',')::uuid[]) AND household_id = t.household_id
         UNION ALL SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id)
         SELECT id FROM sub)`;
  }
  // words from the category match start a word in the payee ("rent" is not in "Current account fee")
  const alsoWords = a.alsoQ
    ?.split("|")
    .map((x) => x.trim().replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean)
    .slice(0, 6);
  let alsoSql: string | null = null;
  if (alsoWords?.length) {
    params.push(`\\m(?:${alsoWords.join("|")})`);
    alsoSql = `(t.payee ~* $${params.length} OR t.memo ~* $${params.length})`;
  }
  // "coffee" may be a category or just the word in a payee's name: either counts
  if (categorySql && alsoSql) where.push(`(${categorySql} OR ${alsoSql})`);
  else if (categorySql) where.push(categorySql);
  else if (alsoSql) where.push(alsoSql);
  if (a.from) add("t.posted_on >= ?", a.from);
  if (a.to) add("t.posted_on <= ?", a.to);
  if (a.q) where.push(textSql(likesOf(a.q)));
  const all = where.join(" AND ");
  // the rows that count for the direction asked
  const dir = a.direction === "out" ? "AND t.amount_minor < 0" : a.direction === "in" ? "AND t.amount_minor > 0" : "";
  const top = Math.min(Math.max(a.top, 1), 50);

  // a confirmed refund offsets the purchase it undoes: spending is the purchases less those offsets, as on Home and in budgets.
  // The offset is taken only for purchases in the same set (the same dates, accounts, categories and words)
  const refundOffset = `COALESCE((SELECT sum(l.amount_minor) FROM refund_links l JOIN transactions t ON t.id = l.original_tx_id
     WHERE l.state = 'confirmed' AND ${all} ${dir}), 0)`;

  const totals = await db.query<{
    n: string;
    out_n: string;
    in_n: string;
    out_sum: string | null;
    in_sum: string | null;
    first_on: string | null;
    last_on: string | null;
  }>(
    `SELECT count(*)::text AS n,
            count(*) FILTER (WHERE t.amount_minor < 0)::text AS out_n,
            count(*) FILTER (WHERE t.amount_minor > 0)::text AS in_n,
            (COALESCE(sum(-t.amount_minor) FILTER (WHERE t.amount_minor < 0), 0) - ${refundOffset})::text AS out_sum,
            sum(t.amount_minor) FILTER (WHERE t.amount_minor > 0)::text AS in_sum,
            to_char(min(t.posted_on),'YYYY-MM-DD') AS first_on, to_char(max(t.posted_on),'YYYY-MM-DD') AS last_on
       FROM transactions t WHERE ${all}`,
    params,
  );
  const tot = totals.rows[0];

  const rowsSql = (order: string, limit: number) =>
    `SELECT t.id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.payee, t.amount_minor::text, t.category_id, t.account_id
       FROM transactions t WHERE ${all} ${dir} ORDER BY ${order}, t.id DESC LIMIT ${limit}`;
  const shape = (r: { id: string; posted_on: string; payee: string; amount_minor: string; category_id: string | null; account_id: string }): SummaryRow => ({
    id: r.id,
    postedOn: r.posted_on,
    payee: r.payee,
    payeeClean: cleanPayee(r.payee),
    amountMinor: r.amount_minor,
    categoryId: r.category_id,
    accountId: r.account_id,
  });
  type R = Parameters<typeof shape>[0];
  const [biggest, smallest, latest, earliest] = await Promise.all([
    db.query<R>(rowsSql("abs(t.amount_minor) DESC", top), params),
    db.query<R>(rowsSql("abs(t.amount_minor) ASC", top), params),
    db.query<R>(rowsSql("t.posted_on DESC", top), params),
    db.query<R>(rowsSql("t.posted_on ASC", 1), params),
  ]);

  let groups: Summary["groups"] = [];
  if (a.group === "category") {
    const g = await db.query<{ cid: string | null; name: string | null; total: string; n: string }>(
      `SELECT cid, name, total, n FROM (SELECT t.category_id AS cid, c.name,
              (sum(abs(t.amount_minor)) - COALESCE((SELECT sum(l.amount_minor) FROM refund_links l JOIN transactions o ON o.id = l.original_tx_id
                  WHERE l.state = 'confirmed' AND o.category_id IS NOT DISTINCT FROM t.category_id AND ${all.replace(/\bt\./g, "o.")} ${dir.replace(/\bt\./g, "o.")}), 0))::text AS total,
              count(*)::text AS n
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE ${all} ${dir} GROUP BY t.category_id, c.name) g ORDER BY total::numeric DESC LIMIT ${top}`,
      params,
    );
    groups = g.rows.map((r) => ({ key: r.cid ?? "none", name: r.name ?? "No category yet", totalMinor: r.total, count: Number(r.n) }));
  } else if (a.group === "payee") {
    // the same payee written several ways is one payee: fold the most-paid spellings together by their cleaned name
    const g = await db.query<{ payee: string; total: string; n: string }>(
      `SELECT t.payee, sum(abs(t.amount_minor))::text AS total, count(*)::text AS n
         FROM transactions t WHERE ${all} ${dir} GROUP BY t.payee ORDER BY sum(abs(t.amount_minor)) DESC LIMIT 400`,
      params,
    );
    const folded = new Map<string, { name: string; total: bigint; n: number }>();
    for (const r of g.rows) {
      const name = cleanPayee(r.payee) || r.payee || "No payee";
      const key = name.toLowerCase();
      const cur = folded.get(key) ?? { name, total: 0n, n: 0 };
      cur.total += BigInt(r.total);
      cur.n += Number(r.n);
      folded.set(key, cur);
    }
    groups = [...folded.entries()]
      .sort((x, y) => (y[1].total > x[1].total ? 1 : y[1].total < x[1].total ? -1 : 0))
      .slice(0, top)
      .map(([key, v]) => ({ key, name: v.name, totalMinor: v.total.toString(), count: v.n }));
  }

  return {
    count: Number(tot?.n ?? 0),
    outCount: Number(tot?.out_n ?? 0),
    inCount: Number(tot?.in_n ?? 0),
    outMinor: tot?.out_sum ?? "0",
    inMinor: tot?.in_sum ?? "0",
    firstOn: tot?.first_on ?? null,
    lastOn: tot?.last_on ?? null,
    biggest: biggest.rows.map(shape),
    smallest: smallest.rows.map(shape),
    latest: latest.rows.map(shape),
    earliest: earliest.rows[0] ? shape(earliest.rows[0]) : null,
    groups,
  };
}
