/**
 * The category feedback loop: a correction teaches the app (for every bank's way of writing the same payee), the
 * person is offered the other transactions of that payee to change too (always after a preview, always undoable),
 * and what is still uncategorised is listed by payee, biggest rupees first.
 *
 * Nothing here recategorises past data without the person choosing the rows.
 */
import { describeNarration, normalizeText, sameMerchant } from "@financer/core";
import type pg from "pg";
import { categoriseRows, learnChoice } from "./categorise-service.js";
import type { Queryable } from "./db.js";
import { withTransaction } from "./db.js";
import { kindFitsSign } from "./rules-service.js";

/** What the transaction's payee and memo say together: the line the bank wrote. */
export const narrationOf = (payee: string, memo: string): string => `${payee} ${memo}`.trim();

/** Kinds that are real spending or income; moving money between the person's own accounts is not learned from. */
const PLAIN_KINDS = ["standard", "one_time"];

/** A cheap text filter to narrow the candidates in SQL; the exact test is the merchant key, in code. */
function coarseToken(merchantKey: string): string {
  const letters = merchantKey.replace(/^p-/, "").replace(/[^a-z0-9]/g, "");
  return letters.slice(0, 4);
}
const likeOf = (token: string) => `%${token.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

interface TxFact {
  id: string;
  payee: string;
  memo: string;
  amount_minor: string;
  is_transfer: boolean;
  kind: string;
}

/**
 * Remember the person's choice of `categoryId` for these transactions' payees, once per payee. Never for a
 * transfer, a refund (either side of a refund link), a transfer-type category, or a payee with no name.
 * Returns how many payees were learned. A split is not learned from: one payee spread over several categories
 * does not say which one to pick next time.
 */
export async function learnFromCorrections(
  db: Queryable,
  args: { userId: string; householdId: string; ids: string[]; categoryId: string; secret: string },
): Promise<number> {
  if (args.ids.length === 0) return 0;
  const cat = await db.query<{ kind: string }>(
    "SELECT kind FROM categories WHERE id = $1 AND household_id = $2",
    [args.categoryId, args.householdId],
  );
  if (!cat.rowCount || cat.rows[0]?.kind === "transfer") return 0;
  const { rows } = await db.query<TxFact>(
    `SELECT t.id, t.payee, t.memo, t.amount_minor::text, t.is_transfer, t.kind
       FROM transactions t
      WHERE t.household_id = $1 AND t.id = ANY($2::uuid[]) AND NOT t.is_transfer AND NOT t.is_split
        AND t.kind = ANY($3::text[])
        AND NOT EXISTS (SELECT 1 FROM refund_links l WHERE l.refund_tx_id = t.id OR l.original_tx_id = t.id)`,
    [args.householdId, args.ids, PLAIN_KINDS],
  );
  const byKey = new Map<string, string>();
  for (const r of rows) {
    const narration = narrationOf(r.payee, r.memo);
    const key = describeNarration(narration).merchantKey;
    if (key && !byKey.has(key)) byKey.set(key, narration);
  }
  let learned = 0;
  for (const narration of byKey.values()) {
    if (await learnChoice(db, args.userId, args.householdId, narration, args.categoryId, args.secret))
      learned++;
  }
  return learned;
}

export interface SimilarRow {
  id: string;
  payee: string;
  postedOn: string;
  amountMinor: string;
  categoryId: string | null;
}

export interface SimilarPreview {
  merchantKey: string;
  /** how the payee reads best ("Swiggy") */
  label: string;
  count: number;
  /** the sum of the amounts' size, in minor units, as text */
  totalMinor: string;
  /** the rows to show with a tick each (newest first, at most 50) */
  rows: SimilarRow[];
  /** every id the person could tick (at most 500), so "all of them" is one click */
  ids: string[];
}

interface Candidate {
  id: string;
  payee: string;
  memo: string;
  amount_minor: string;
  posted_on: string;
  category_id: string | null;
}

/**
 * Other transactions of the same payee that are uncategorised or in a different category, so a correction can be
 * carried to them with a tick. Locked categories (the person's own earlier choices), transfers, splits and rows the
 * new category does not fit (income/expense direction) are never offered.
 */
export async function similarTransactions(
  db: Queryable,
  args: { householdId: string; userId: string; transactionId: string; categoryId: string },
): Promise<SimilarPreview | null> {
  const src = await db.query<{ payee: string; memo: string }>(
    "SELECT payee, memo FROM transactions WHERE id = $1 AND household_id = $2",
    [args.transactionId, args.householdId],
  );
  const origin = src.rows[0];
  if (!origin) return null;
  const info = describeNarration(narrationOf(origin.payee, origin.memo));
  const empty: SimilarPreview = { merchantKey: "", label: "", count: 0, totalMinor: "0", rows: [], ids: [] };
  if (!info.merchantKey) return empty;
  const cat = await db.query<{ kind: string }>(
    "SELECT kind FROM categories WHERE id = $1 AND household_id = $2",
    [args.categoryId, args.householdId],
  );
  const catKind = cat.rows[0]?.kind;
  if (!catKind || catKind === "transfer")
    return { ...empty, merchantKey: info.merchantKey, label: info.counterparty };

  const { rows } = await db.query<Candidate>(
    `SELECT t.id, t.payee, t.memo, t.amount_minor::text, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.category_id
       FROM transactions t
      WHERE t.household_id = $1
        AND (t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
        AND (t.account_id IS NULL OR acct_editable(t.account_id, $2))
        AND NOT t.is_transfer AND NOT t.is_split AND t.kind = ANY($3::text[])
        AND t.id <> $4 AND t.category_id IS DISTINCT FROM $5
        AND NOT ('category' = ANY(t.locked_attrs)) AND t.categorized_by <> 'user'
        AND (t.payee ILIKE $6 OR t.memo ILIKE $6)
      ORDER BY t.posted_on DESC, t.id DESC LIMIT 5000`,
    [
      args.householdId,
      args.userId,
      PLAIN_KINDS,
      args.transactionId,
      args.categoryId,
      likeOf(coarseToken(info.merchantKey)),
    ],
  );
  const same = rows.filter(
    (r) =>
      sameMerchant(info.merchantKey, describeNarration(narrationOf(r.payee, r.memo)).merchantKey) &&
      kindFitsSign(catKind, r.amount_minor),
  );
  let total = 0n;
  for (const r of same)
    total += BigInt(r.amount_minor) < 0n ? -BigInt(r.amount_minor) : BigInt(r.amount_minor);
  return {
    merchantKey: info.merchantKey,
    label: info.counterparty,
    count: same.length,
    totalMinor: total.toString(),
    rows: same.slice(0, 50).map((r) => ({
      id: r.id,
      payee: r.payee,
      postedOn: r.posted_on,
      amountMinor: r.amount_minor,
      categoryId: r.category_id,
    })),
    ids: same.slice(0, 500).map((r) => r.id),
  };
}

const KEEP_DAYS = 30;

/**
 * Put the chosen transactions in `categoryId`. Only rows the person may change, that are not locked, not transfers
 * or splits, and that the category fits. One database transaction, and a batch record so it can be undone.
 */
export async function applyToSimilar(
  pool: pg.Pool,
  args: {
    householdId: string;
    userId: string;
    ids: string[];
    categoryId: string;
    secret: string;
    /** rows carried over from a choice on another row: marked "learned", not locked, and not learned from again */
    carried?: boolean;
  },
): Promise<{ batchId: string | null; changed: number; skipped: number }> {
  const cat = await pool.query<{ kind: string }>(
    "SELECT kind FROM categories WHERE id = $1 AND household_id = $2",
    [args.categoryId, args.householdId],
  );
  const catKind = cat.rows[0]?.kind;
  if (!catKind) throw new Error("That category does not exist");
  const result = await withTransaction(pool, async (db) => {
    const { rows } = await db.query<{
      id: string;
      amount_minor: string;
      category_id: string | null;
      categorized_by: string;
    }>(
      `SELECT id, amount_minor::text, category_id, categorized_by FROM transactions
        WHERE household_id = $1 AND id = ANY($2::uuid[]) AND (account_id IS NULL OR acct_editable(account_id, $3))
          AND NOT is_transfer AND NOT is_split AND kind = ANY($4::text[]) AND NOT ('category' = ANY(locked_attrs))
          AND category_id IS DISTINCT FROM $5
        FOR UPDATE`,
      [args.householdId, args.ids, args.userId, PLAIN_KINDS, args.categoryId],
    );
    const fit = rows.filter((r) => kindFitsSign(catKind, r.amount_minor));
    if (fit.length === 0) return { batchId: null as string | null, changed: 0, ids: [] as string[] };
    const batch = await db.query<{ id: string }>(
      "INSERT INTO category_change_batches (household_id, created_by, category_id) VALUES ($1,$2,$3) RETURNING id",
      [args.householdId, args.userId, args.categoryId],
    );
    const batchId = batch.rows[0]?.id as string;
    await db.query(
      `INSERT INTO category_change_items (batch_id, transaction_id, old_category_id, old_categorized_by)
       SELECT $1, a, b, c FROM unnest($2::uuid[], $3::uuid[], $4::text[]) AS t(a, b, c)`,
      [batchId, fit.map((r) => r.id), fit.map((r) => r.category_id), fit.map((r) => r.categorized_by)],
    );
    if (args.carried)
      await db.query(
        "UPDATE transactions SET category_id = $1, categorized_by = 'learned', updated_at = now() WHERE household_id = $2 AND id = ANY($3::uuid[])",
        [args.categoryId, args.householdId, fit.map((r) => r.id)],
      );
    else
      await db.query(
        `UPDATE transactions SET category_id = $1, categorized_by = 'user', updated_at = now(), user_modified = true,
                locked_attrs = (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM unnest(locked_attrs || ARRAY['category']::text[]) x)
          WHERE household_id = $2 AND id = ANY($3::uuid[])`,
        [args.categoryId, args.householdId, fit.map((r) => r.id)],
      );
    await db.query(
      "DELETE FROM category_change_batches WHERE household_id = $1 AND created_at < now() - ($2 || ' days')::interval",
      [args.householdId, String(KEEP_DAYS)],
    );
    return { batchId, changed: fit.length, ids: fit.map((r) => r.id) };
  });
  if (result.ids.length > 0 && !args.carried)
    await learnFromCorrections(pool, {
      userId: args.userId,
      householdId: args.householdId,
      ids: result.ids,
      categoryId: args.categoryId,
      secret: args.secret,
    });
  return { batchId: result.batchId, changed: result.changed, skipped: args.ids.length - result.changed };
}

/**
 * Take a batch back. A transaction is only restored if it still carries the category the batch gave it, so
 * anything the person changed since is left alone. What the app learned from the correction stays: that was real.
 */
export async function undoBatch(
  pool: pg.Pool,
  args: { householdId: string; batchId: string },
): Promise<{ restored: number } | null> {
  return withTransaction(pool, async (db) => {
    const b = await db.query<{ category_id: string | null; undone_at: string | null }>(
      "SELECT category_id, undone_at FROM category_change_batches WHERE id = $1 AND household_id = $2 FOR UPDATE",
      [args.batchId, args.householdId],
    );
    const batch = b.rows[0];
    if (!batch || batch.undone_at) return null;
    const res = await db.query(
      `UPDATE transactions t
          SET category_id = i.old_category_id, categorized_by = i.old_categorized_by, updated_at = now(),
              locked_attrs = array_remove(t.locked_attrs, 'category')
         FROM category_change_items i
        WHERE i.batch_id = $1 AND t.id = i.transaction_id AND t.household_id = $2
          AND t.category_id IS NOT DISTINCT FROM $3::uuid`,
      [args.batchId, args.householdId, batch.category_id],
    );
    await db.query("UPDATE category_change_batches SET undone_at = now() WHERE id = $1", [args.batchId]);
    return { restored: res.rowCount ?? 0 };
  });
}

export interface WorklistGroup {
  merchantKey: string;
  label: string;
  count: number;
  /** total of the amounts' size, minor units as text: what is at stake */
  totalMinor: string;
  /** how much of it is money out, so "mostly spending" reads right */
  outMinor: string;
  ids: string[];
  truncated: boolean;
  sample: { payee: string; postedOn: string; amountMinor: string }[];
  /** the built-in list's idea, by category name; null when nothing can honestly be said */
  suggestion: { categoryName: string; why: string } | null;
}

/**
 * What still has no category, grouped by payee and ranked by rupees, so a handful of choices clears most of the
 * money. Groups the person has said "not now" to are left out until the snooze ends.
 */
export async function needsCategoryGroups(
  db: Queryable,
  args: { householdId: string; userId: string; limit?: number; secret?: string },
): Promise<{ groups: WorklistGroup[]; uncategorisedCount: number; snoozed: number }> {
  const { rows } = await db.query<{
    id: string;
    payee: string;
    memo: string;
    amount_minor: string;
    posted_on: string;
  }>(
    `SELECT t.id, t.payee, t.memo, t.amount_minor::text, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on
       FROM transactions t
      WHERE t.household_id = $1
        AND (t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
        AND t.category_id IS NULL AND NOT t.is_transfer AND NOT t.is_split AND NOT t.excluded
        AND t.kind = ANY($3::text[]) AND t.amount_minor <> 0
      ORDER BY t.posted_on DESC, t.id DESC LIMIT 20000`,
    [args.householdId, args.userId, PLAIN_KINDS],
  );
  const snoozes = await db.query<{ merchant_key: string }>(
    "SELECT merchant_key FROM category_worklist_snoozes WHERE household_id = $1 AND user_id = $2 AND snoozed_until >= CURRENT_DATE",
    [args.householdId, args.userId],
  );
  const snoozed = new Set(snoozes.rows.map((s) => s.merchant_key));

  const groups = new Map<string, WorklistGroup & { total: bigint; out: bigint }>();
  for (const r of rows) {
    const info = describeNarration(narrationOf(r.payee, r.memo));
    // a person paid by UPI and the same name on a card line are one payee: the "p-" of the key is not part of who it is
    const key = info.merchantKey.replace(/^p-/, "") || `text:${normalizeText(r.payee).slice(0, 40)}`;
    if (key === "text:") continue;
    let g = groups.get(key);
    if (!g) {
      g = {
        merchantKey: key,
        label: info.counterparty || r.payee,
        count: 0,
        totalMinor: "0",
        outMinor: "0",
        ids: [],
        truncated: false,
        sample: [],
        suggestion: null,
        total: 0n,
        out: 0n,
      };
      groups.set(key, g);
    }
    const n = BigInt(r.amount_minor);
    g.count++;
    g.total += n < 0n ? -n : n;
    if (n < 0n) g.out += -n;
    if (g.ids.length < 500) g.ids.push(r.id);
    else g.truncated = true;
    if (g.sample.length < 3)
      g.sample.push({ payee: r.payee, postedOn: r.posted_on, amountMinor: r.amount_minor });
  }

  const visible = [...groups.values()].filter((g) => !snoozed.has(g.merchantKey) && !snoozed.has(`p-${g.merchantKey}`));
  visible.sort((a, b) => (a.total === b.total ? b.count - a.count : a.total > b.total ? -1 : 1));
  const top = visible.slice(0, args.limit ?? 100);
  const firsts = top.map((g) => {
    const first =
      rows.find((r) => sameMerchant(g.merchantKey, describeNarration(narrationOf(r.payee, r.memo)).merchantKey)) ?? rows[0];
    return { g, first };
  });
  for (const g of top) {
    g.totalMinor = g.total.toString();
    g.outMinor = g.out.toString();
  }
  // what the household chose before, its rules, the dictionary and its own history all get a say, not the built-in list alone
  const lines = firsts.flatMap(({ first }) =>
    first
      ? [{ narration: narrationOf(first.payee, first.memo), payee: first.payee, memo: first.memo, amountMinor: BigInt(first.amount_minor) }]
      : [],
  );
  const said = await categoriseRows(db, args.householdId, args.userId, lines, { hintSecret: args.secret ?? "" });
  const names = new Map(
    (
      await db.query<{ id: string; name: string }>("SELECT id, name FROM categories WHERE household_id = $1", [args.householdId])
    ).rows.map((c) => [c.id, c.name]),
  );
  let at = 0;
  for (const { g, first } of firsts) {
    if (!first) continue;
    const hit = said[at++];
    const name = hit?.categoryId ? names.get(hit.categoryId) : undefined;
    if (hit && name && hit.provenance) g.suggestion = { categoryName: name, why: hit.why };
  }
  return {
    groups: top.map(({ total: _t, out: _o, ...g }) => g),
    uncategorisedCount: rows.length,
    snoozed: groups.size - visible.length,
  };
}

export async function snoozeGroup(
  db: Queryable,
  args: { householdId: string; userId: string; merchantKey: string; days: number },
): Promise<void> {
  await db.query(
    `INSERT INTO category_worklist_snoozes (household_id, user_id, merchant_key, snoozed_until)
     VALUES ($1,$2,$3, CURRENT_DATE + $4::int)
     ON CONFLICT (household_id, user_id, merchant_key) DO UPDATE SET snoozed_until = EXCLUDED.snoozed_until`,
    [args.householdId, args.userId, args.merchantKey.slice(0, 120), args.days],
  );
}

/**
 * After the person puts a payment in a category, the household's other payments to the same payee follow, in one step that
 * can be undone. Payments the person chose themselves (locked), transfers, splits, refunds and anything the category does not
 * fit (money in against an expense category) are never touched. Returns what changed so the screen can say so.
 */
export async function carryToSame(
  pool: pg.Pool,
  args: { householdId: string; userId: string; ids: string[]; categoryId: string; secret: string },
): Promise<{ batchId: string | null; changed: number; label: string }> {
  const picked = new Set(args.ids);
  const found = new Map<string, string>();
  const seenKeys = new Set<string>();
  let label = "";
  for (const id of args.ids.slice(0, 25)) {
    const src = await pool.query<{ payee: string; memo: string }>(
      "SELECT payee, memo FROM transactions WHERE id = $1 AND household_id = $2",
      [id, args.householdId],
    );
    const origin = src.rows[0];
    if (!origin) continue;
    const key = describeNarration(narrationOf(origin.payee, origin.memo)).merchantKey.replace(/^p-/, "");
    // one search per payee, not one per row
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const preview = await similarTransactions(pool, {
      householdId: args.householdId,
      userId: args.userId,
      transactionId: id,
      categoryId: args.categoryId,
    });
    if (!preview) continue;
    if (!label) label = preview.label;
    for (const sid of preview.ids) if (!picked.has(sid)) found.set(sid, sid);
  }
  if (found.size === 0) return { batchId: null, changed: 0, label };
  const done = await applyToSimilar(pool, {
    householdId: args.householdId,
    userId: args.userId,
    ids: [...found.keys()].slice(0, 500),
    categoryId: args.categoryId,
    secret: args.secret,
    carried: true,
  });
  return { batchId: done.batchId, changed: done.changed, label };
}
