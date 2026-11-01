/**
 * Transactions: list (filters + keyset pagination), create, edit, delete, transfers, bulk actions.
 * Every statement is scoped by household_id. Amounts travel as integer strings in minor units.
 */
import {
  cleanPayee,
  IsoDateString,
  safeBigInt,
  TransactionInput,
  TransactionPatch,
  TransactionQuery,
  TransactionSummaryQuery,
  transferKindFor,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { autoCategoriseStored, categoryIdForCatalogueName } from "../categorise-service.js";
import { summariseTransactions } from "../transaction-summary-service.js";
import {
  applyToSimilar,
  carryToSame,
  learnFromCorrections,
  needsCategoryGroups,
  similarTransactions,
  snoozeGroup,
  undoBatch,
} from "../category-loop-service.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { applyRulesToUncategorized, kindFitsSign, runRules } from "../rules-service.js";
import { suggestRefunds } from "../statement-reality-service.js";

interface TxRow {
  id: string;
  account_id: string;
  posted_on: string;
  amount_minor: string;
  payee: string;
  memo: string;
  category_id: string | null;
  is_transfer: boolean;
  transfer_group: string | null;
  categorized_by: string;
  merchant_id: string | null;
  notes: string;
  excluded: boolean;
  kind: string;
  is_split: boolean;
  state: string;
  /** what refunds have been matched against this purchase, and what of this credit has been matched to purchases */
  refunded_minor: string;
  refund_of_minor: string;
  updated_at: string;
  tag_ids: string[];
}

const wrongDirection = () =>
  badRequest(
    "That category is for the other direction: use an income category for money in and an expense category for money out",
  );

function present(r: TxRow) {
  return {
    id: r.id,
    accountId: r.account_id,
    postedOn: r.posted_on,
    amountMinor: r.amount_minor,
    payee: r.payee,
    payeeClean: cleanPayee(r.payee),
    memo: r.memo,
    categoryId: r.category_id,
    isTransfer: r.is_transfer,
    transferGroup: r.transfer_group,
    categorizedBy: r.categorized_by,
    merchantId: r.merchant_id,
    notes: r.notes,
    excluded: r.excluded,
    kind: r.kind,
    isSplit: r.is_split,
    state: r.state,
    refundedMinor: r.refunded_minor,
    refundOfMinor: r.refund_of_minor,
    // microsecond precision, as text, so it can be sent back to detect a concurrent edit
    updatedAt: r.updated_at,
    tagIds: r.tag_ids,
  };
}

const TX_COLUMNS = `t.id, t.account_id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text,
  t.payee, t.memo, t.category_id, t.is_transfer, t.transfer_group, t.categorized_by,
  t.merchant_id, t.notes, t.excluded, t.kind, t.is_split, t.state,
  COALESCE((SELECT sum(l.amount_minor) FROM refund_links l WHERE l.original_tx_id = t.id AND l.state = 'confirmed'), 0)::text AS refunded_minor,
  COALESCE((SELECT sum(l.amount_minor) FROM refund_links l WHERE l.refund_tx_id = t.id AND l.state = 'confirmed'), 0)::text AS refund_of_minor,
  to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
  COALESCE((SELECT array_agg(tt.tag_id) FROM transaction_tags tt WHERE tt.transaction_id = t.id), '{}') AS tag_ids`;

/** Tags and merchants must belong to the caller's household; checked once, here, for create and edit. */
async function assertOwned(
  pool: import("pg").Pool,
  householdId: string,
  tagIds: string[] | undefined,
  merchantId: string | null | undefined,
): Promise<void> {
  if (tagIds && tagIds.length > 0) {
    const { rows } = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM tags WHERE household_id = $1 AND id = ANY($2::uuid[])",
      [householdId, tagIds],
    );
    if (Number(rows[0]?.n) !== new Set(tagIds).size) throw badRequest("One of those tags does not exist");
  }
  if (merchantId) {
    const m = await pool.query("SELECT 1 FROM merchants WHERE id = $1 AND household_id = $2", [
      merchantId,
      householdId,
    ]);
    if (!m.rowCount) throw badRequest("That merchant does not exist");
  }
}

const CURSOR_RE = /^(\d{4}-\d{2}-\d{2})\|([0-9a-f-]{36})$/;

export async function transactionRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  // answer-sized figures over everything that matches (for questions about the records)
  app.get("/summary", async (request) => {
    const a = requireAuth(request);
    const q = TransactionSummaryQuery.parse(request.query);
    return summariseTransactions(pool, { householdId: a.householdId, userId: a.userId, ...q, top: q.top });
  });

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const q = TransactionQuery.parse(request.query);
    const where: string[] = [
      "t.household_id = $1",
      "($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))",
    ];
    const params: unknown[] = [a.householdId, a.userId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (q.accountId) add("t.account_id = ?", q.accountId);
    if (q.categoryId === "none") where.push("t.category_id IS NULL AND NOT t.is_transfer");
    else if (q.categoryId) {
      // a category includes everything inside it
      add(
        `t.category_id IN (WITH RECURSIVE sub AS (
           SELECT id FROM categories WHERE id = ? AND household_id = t.household_id
           UNION ALL SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id)
           SELECT id FROM sub)`,
        q.categoryId,
      );
    }
    if (q.from) add("t.posted_on >= ?", q.from);
    if (q.to) add("t.posted_on <= ?", q.to);
    if (q.tagId === "none")
      where.push("NOT EXISTS (SELECT 1 FROM transaction_tags x WHERE x.transaction_id = t.id)");
    else if (q.tagId)
      add(
        "EXISTS (SELECT 1 FROM transaction_tags x WHERE x.transaction_id = t.id AND x.tag_id = ?)",
        q.tagId,
      );
    if (q.merchantId === "none") where.push("t.merchant_id IS NULL");
    else if (q.merchantId) add("t.merchant_id = ?", q.merchantId);
    if (q.kind) add("t.kind = ?", q.kind);
    if (q.excluded) add("t.excluded = ?", q.excluded === "true");
    if (q.q) {
      // substring search; the pattern is a bound parameter and wildcards typed by the user are escaped
      const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      params.push(like);
      where.push(`(t.payee ILIKE $${params.length} OR t.memo ILIKE $${params.length})`);
    }
    if (q.cursor) {
      const m = CURSOR_RE.exec(q.cursor);
      if (!m) throw badRequest("Invalid cursor");
      params.push(m[1], m[2]);
      where.push(`(t.posted_on, t.id) < ($${params.length - 1}::date, $${params.length}::uuid)`);
    }
    params.push(q.limit + 1);
    const { rows } = await pool.query<TxRow>(
      `SELECT ${TX_COLUMNS} FROM transactions t WHERE ${where.join(" AND ")}
        ORDER BY t.posted_on DESC, t.id DESC LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      transactions: page.map(present),
      nextCursor: rows.length > q.limit && last ? `${last.posted_on}|${last.id}` : null,
    };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = TransactionInput.parse(request.body);
    const account = await pool.query(
      "SELECT 1 FROM accounts WHERE id = $1 AND household_id = $2 AND acct_editable(id, $3)",
      [input.accountId, a.householdId, a.userId],
    );
    if (!account.rowCount) throw badRequest("That account does not exist");
    await assertOwned(pool, a.householdId, input.tagIds, input.merchantId);
    const categoryId = input.categoryId;
    const by = categoryId ? "user" : "";
    if (categoryId) {
      const c = await pool.query<{ kind: string }>(
        "SELECT kind FROM categories WHERE id = $1 AND household_id = $2",
        [categoryId, a.householdId],
      );
      if (!c.rowCount) throw badRequest("That category does not exist");
      if (!kindFitsSign(c.rows[0]?.kind as string, input.amountMinor)) throw wrongDirection();
    }
    // attributes the person chose themselves are theirs: rules will not override them
    const locked: string[] = [];
    if (categoryId) locked.push("category");
    if (input.merchantId) locked.push("merchant");
    if (input.tagIds.length > 0) locked.push("tags");
    if (input.kind !== "standard") locked.push("kind");
    const id = await withTransaction(pool, async (db) => {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, category_id,
                                   categorized_by, created_by, merchant_id, notes, kind, locked_attrs, state)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [
          a.householdId,
          input.accountId,
          input.postedOn,
          input.amountMinor,
          input.payee,
          input.memo,
          categoryId,
          by,
          a.userId,
          input.merchantId,
          input.notes,
          input.kind,
          locked,
          input.state,
        ],
      );
      const newId = ins.rows[0]?.id as string;
      if (input.tagIds.length > 0) {
        await db.query(
          "INSERT INTO transaction_tags (transaction_id, tag_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING",
          [newId, input.tagIds],
        );
      }
      return newId;
    });
    await runRules(pool, a.householdId, { ids: [id] });
    // no category given: what the household chose before for this payee, the dictionary and its own history say what it was for
    if (categoryId) {
      // choosing a category while adding a payment is a choice like any other: it is learned, and the rest of that payee follows
      const secret = app.config.FIELD_ENCRYPTION_KEY ?? "";
      await learnFromCorrections(pool, { userId: a.userId, householdId: a.householdId, ids: [id], categoryId, secret });
      if (a.settings.carryCategoryToSamePayee)
        await carryToSame(pool, { householdId: a.householdId, userId: a.userId, ids: [id], categoryId, secret });
    } else
      await autoCategoriseStored(pool, {
        householdId: a.householdId,
        userId: a.userId,
        secret: app.config.FIELD_ENCRYPTION_KEY ?? "",
        ids: [id],
      });
    // a credit may be the refund of something already bought: suggest the match, never apply it
    await suggestRefunds(pool, a.householdId, a.settings, { txIds: [id] });
    const created = await pool.query<TxRow>(`SELECT ${TX_COLUMNS} FROM transactions t WHERE t.id = $1`, [id]);
    const row = created.rows[0] as TxRow;
    await audit(pool, request, "transaction.create", "transaction", row.id);
    return reply.status(201).send({ transaction: present(row) });
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const patch = TransactionPatch.parse(request.body);

    // what is stored now: only what really changes is written, and only that is locked against rules
    const found = await pool.query<{
      posted_on: string;
      amount_minor: string;
      payee: string;
      memo: string;
      notes: string;
      category_id: string | null;
      merchant_id: string | null;
      excluded: boolean;
      kind: string;
      state: string;
      tag_ids: string[];
    }>(
      `SELECT to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text, t.payee, t.memo, t.notes,
              t.category_id, t.merchant_id, t.excluded, t.kind, t.state,
              COALESCE((SELECT array_agg(tt.tag_id::text) FROM transaction_tags tt WHERE tt.transaction_id = t.id), '{}') AS tag_ids
         FROM transactions t WHERE t.id = $1 AND t.household_id = $2 AND acct_editable(t.account_id, $3)`,
      [id, a.householdId, a.userId],
    );
    const cur = found.rows[0];
    if (!cur) throw notFound("Transaction not found");

    const sameTags = (x: string[], y: string[]) =>
      x.length === y.length && [...x].sort().join() === [...y].sort().join();
    const changed = {
      postedOn: patch.postedOn !== undefined && patch.postedOn !== cur.posted_on,
      amount: patch.amountMinor !== undefined && patch.amountMinor !== cur.amount_minor,
      payee: patch.payee !== undefined && patch.payee !== cur.payee,
      memo: patch.memo !== undefined && patch.memo !== cur.memo,
      notes: patch.notes !== undefined && patch.notes !== cur.notes,
      category: patch.categoryId !== undefined && patch.categoryId !== cur.category_id,
      merchant: patch.merchantId !== undefined && patch.merchantId !== cur.merchant_id,
      excluded: patch.excluded !== undefined && patch.excluded !== cur.excluded,
      kind: patch.kind !== undefined && patch.kind !== cur.kind,
      state: patch.state !== undefined && patch.state !== cur.state,
      tags: patch.tagIds !== undefined && !sameTags(patch.tagIds, cur.tag_ids),
    };
    if (!Object.values(changed).some(Boolean)) return { ok: true, categoryChanged: false };

    const finalCategory = patch.categoryId !== undefined ? patch.categoryId : cur.category_id;
    if (finalCategory && (changed.category || changed.amount)) {
      const c = await pool.query<{ kind: string }>(
        "SELECT kind FROM categories WHERE id = $1 AND household_id = $2",
        [finalCategory, a.householdId],
      );
      if (!c.rowCount) throw badRequest("That category does not exist");
      if (!kindFitsSign(c.rows[0]?.kind as string, patch.amountMinor ?? cur.amount_minor))
        throw wrongDirection();
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if (changed.postedOn) push("posted_on", patch.postedOn);
    if (changed.amount) push("amount_minor", patch.amountMinor);
    if (changed.payee) push("payee", patch.payee);
    if (changed.memo) push("memo", patch.memo);
    if (changed.category) {
      push("category_id", patch.categoryId);
      sets.push(`categorized_by = '${patch.categoryId ? "user" : ""}'`);
    }
    if (changed.merchant) push("merchant_id", patch.merchantId);
    if (changed.notes) push("notes", patch.notes);
    if (changed.excluded) push("excluded", patch.excluded);
    if (changed.kind) push("kind", patch.kind);
    if (changed.state) push("state", patch.state);
    await assertOwned(
      pool,
      a.householdId,
      changed.tags ? patch.tagIds : undefined,
      changed.merchant ? patch.merchantId : undefined,
    );
    const lockNow: string[] = [];
    if (changed.category) lockNow.push("'category'");
    if (changed.merchant) lockNow.push("'merchant'");
    if (changed.tags) lockNow.push("'tags'");
    if (changed.payee) lockNow.push("'payee'");
    if (changed.excluded) lockNow.push("'excluded'");
    if (changed.kind) lockNow.push("'kind'");
    if (lockNow.length > 0) {
      sets.push(
        `locked_attrs = (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM unnest(locked_attrs || ARRAY[${lockNow.join(",")}]::text[]) x)`,
      );
    }
    // a person's correction is never overwritten by a later re-import
    sets.push("user_modified = true", "updated_at = now()");
    params.push(id, a.householdId, a.userId);
    const idAt = params.length - 2;
    const householdAt = params.length - 1;
    const userAt = params.length;
    let expectedClause = "";
    if (patch.expectedUpdatedAt) {
      params.push(patch.expectedUpdatedAt);
      expectedClause = ` AND to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') = $${params.length}`;
    }
    const done = await withTransaction(pool, async (db) => {
      const res = await db.query(
        `UPDATE transactions SET ${sets.join(", ")}
          WHERE id = $${idAt} AND household_id = $${householdAt}
            AND acct_editable(account_id, $${userAt})${expectedClause}`,
        params,
      );
      if (res.rowCount === 0) {
        // either it is not there, or someone changed it since this person opened it
        if (patch.expectedUpdatedAt) {
          const still = await db.query(
            "SELECT 1 FROM transactions WHERE id = $1 AND household_id = $2 AND acct_editable(account_id, $3)",
            [id, a.householdId, a.userId],
          );
          if (still.rowCount)
            throw conflict(
              "This was changed by someone else while you were editing it. Reload to see their change.",
            );
        }
        return false;
      }
      if (changed.tags && patch.tagIds !== undefined) {
        await db.query("DELETE FROM transaction_tags WHERE transaction_id = $1", [id]);
        if (patch.tagIds.length > 0) {
          await db.query(
            "INSERT INTO transaction_tags (transaction_id, tag_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING",
            [id, patch.tagIds],
          );
        }
      }
      return true;
    });
    if (!done) throw notFound("Transaction not found");
    const secret = app.config.FIELD_ENCRYPTION_KEY ?? "";
    // a correction teaches the app this payee, for every bank's way of writing it, and the rest of that payee follow
    let carried: { batchId: string | null; changed: number; label: string } = { batchId: null, changed: 0, label: "" };
    if (changed.category && patch.categoryId) {
      await learnFromCorrections(pool, {
        userId: a.userId,
        householdId: a.householdId,
        ids: [id],
        categoryId: patch.categoryId,
        secret,
      });
      if (a.settings.carryCategoryToSamePayee)
        carried = await carryToSame(pool, { householdId: a.householdId, userId: a.userId, ids: [id], categoryId: patch.categoryId, secret });
    } else if ((changed.payee || changed.memo) && !changed.category) {
      // the words changed, so what the app made of them may too (a category the person chose stays)
      await autoCategoriseStored(pool, { householdId: a.householdId, userId: a.userId, secret, ids: [id], replaceAuto: true });
    }
    await audit(pool, request, "transaction.update", "transaction", id, { fields: Object.keys(patch) });
    return { ok: true, categoryChanged: changed.category, alsoChanged: carried.changed, batchId: carried.batchId, label: carried.label };
  });

  /** "Yes, that suggestion is right": it becomes the person's own choice, locked against rules, and is learned. */
  app.post<{ Params: { id: string } }>("/:id/confirm-category", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const res = await pool.query<{ category_id: string }>(
      `UPDATE transactions SET categorized_by = 'user', updated_at = now(), user_modified = true,
              locked_attrs = (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM unnest(locked_attrs || ARRAY['category']::text[]) x)
        WHERE id = $1 AND household_id = $2 AND category_id IS NOT NULL AND acct_editable(account_id, $3)
        RETURNING category_id`,
      [id, a.householdId, a.userId],
    );
    const categoryId = res.rows[0]?.category_id;
    if (!categoryId) throw notFound("Transaction not found, or it has no category to confirm");
    await learnFromCorrections(pool, {
      userId: a.userId,
      householdId: a.householdId,
      ids: [id],
      categoryId,
      secret: app.config.FIELD_ENCRYPTION_KEY ?? "",
    });
    const carried = a.settings.carryCategoryToSamePayee
      ? await carryToSame(pool, { householdId: a.householdId, userId: a.userId, ids: [id], categoryId, secret: app.config.FIELD_ENCRYPTION_KEY ?? "" })
      : { batchId: null, changed: 0, label: "" };
    await audit(pool, request, "transaction.confirm_category", "transaction", id);
    return { ok: true, alsoChanged: carried.changed, batchId: carried.batchId, label: carried.label };
  });

  /** After a correction: the other transactions of the same payee, to tick, before anything is changed. */
  app.post("/similar", async (request) => {
    const a = requireAuth(request);
    const body = z.object({ transactionId: Uuid, categoryId: Uuid }).parse(request.body);
    const preview = await similarTransactions(pool, {
      householdId: a.householdId,
      userId: a.userId,
      ...body,
    });
    if (!preview) throw notFound("Transaction not found");
    return preview;
  });

  app.post("/similar/apply", async (request) => {
    const a = requireWriter(request);
    const body = z.object({ ids: z.array(Uuid).min(1).max(500), categoryId: Uuid }).parse(request.body);
    const r = await applyToSimilar(pool, {
      householdId: a.householdId,
      userId: a.userId,
      ids: body.ids,
      categoryId: body.categoryId,
      secret: app.config.FIELD_ENCRYPTION_KEY ?? "",
    }).catch((e: unknown) => {
      if (e instanceof Error && e.message === "That category does not exist") throw badRequest(e.message);
      throw e;
    });
    await audit(pool, request, "transaction.similar_apply", "transaction", "", { changed: r.changed });
    return r;
  });

  app.post("/similar/undo", async (request) => {
    const a = requireWriter(request);
    const { batchId } = z.object({ batchId: Uuid }).parse(request.body);
    const r = await undoBatch(pool, { householdId: a.householdId, batchId });
    if (!r) throw notFound("Nothing to undo: that change was already taken back, or is too old");
    await audit(pool, request, "transaction.similar_undo", "transaction", "", { restored: r.restored });
    return r;
  });

  /** What still has no category, by payee, biggest rupees first. */
  app.get("/needs-category", async (request) => {
    const a = requireAuth(request);
    return needsCategoryGroups(pool, { householdId: a.householdId, userId: a.userId, secret: app.config.FIELD_ENCRYPTION_KEY ?? "" });
  });

  app.post("/needs-category/snooze", async (request) => {
    const a = requireAuth(request);
    const body = z
      .object({ merchantKey: z.string().min(1).max(120), days: z.number().int().min(1).max(365).default(14) })
      .parse(request.body);
    await snoozeGroup(pool, { householdId: a.householdId, userId: a.userId, ...body });
    return { ok: true };
  });

  /** A suggestion by built-in name ("Groceries") as this household's category, created if it is not there yet. */
  app.post("/needs-category/resolve", async (request) => {
    const a = requireWriter(request);
    const { categoryName } = z.object({ categoryName: z.string().min(1).max(80) }).parse(request.body);
    const categoryId = await categoryIdForCatalogueName(pool, a.householdId, categoryName);
    if (!categoryId) throw notFound("No such built-in category");
    return { categoryId };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    // deleting one leg of a transfer removes both legs, so the books never hold half a transfer
    // every leg must be one this person may change, otherwise nothing is removed
    const legs = await pool.query<{ id: string; editable: boolean }>(
      `SELECT id, acct_editable(account_id, $3) AS editable FROM transactions
        WHERE household_id = $2 AND (id = $1 OR transfer_group = (SELECT transfer_group FROM transactions WHERE id = $1 AND household_id = $2))`,
      [id, a.householdId, a.userId],
    );
    if (legs.rows.length === 0 || legs.rows.some((l) => !l.editable)) throw notFound("Transaction not found");
    const ids = legs.rows.map((l) => l.id);
    const result = await withTransaction(pool, async (client) => {
      // what is removed is kept for 30 days so the delete can be undone; a transaction with a file attached cannot be
      // put back whole (its file goes with it), so that one is not kept and the person is told
      const attached = await client.query("SELECT 1 FROM transaction_attachments WHERE transaction_id = ANY($1::uuid[]) LIMIT 1", [ids]);
      let undoId: string | null = null;
      if (!attached.rowCount) {
        await client.query("DELETE FROM transaction_trash WHERE household_id = $1 AND deleted_at < now() - interval '30 days'", [a.householdId]);
        const kept = await client.query<{ id: string }>(
          `INSERT INTO transaction_trash (household_id, user_id, payload)
           SELECT $1, $2, jsonb_build_object(
             'transactions', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM transactions t WHERE t.id = ANY($3::uuid[])), '[]'::jsonb),
             'tags', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM transaction_tags x WHERE x.transaction_id = ANY($3::uuid[])), '[]'::jsonb),
             'splits', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM transaction_splits x WHERE x.transaction_id = ANY($3::uuid[])), '[]'::jsonb))
           RETURNING id`,
          [a.householdId, a.userId, ids],
        );
        undoId = kept.rows[0]?.id ?? null;
      }
      // remember the file key of what was deleted, so importing the same statement again does not bring it back (G-P1b, O7)
      await client.query(
        `INSERT INTO transaction_tombstones (household_id, account_id, external_key)
         SELECT household_id, account_id, external_key FROM transactions
          WHERE household_id = $1 AND id = ANY($2::uuid[]) AND external_key IS NOT NULL
         ON CONFLICT DO NOTHING`,
        [a.householdId, ids],
      );
      const res = await client.query("DELETE FROM transactions WHERE household_id = $1 AND id = ANY($2::uuid[])", [a.householdId, ids]);
      return { removed: res.rowCount ?? 0, undoId, hadFile: Boolean(attached.rowCount) };
    });
    if (result.removed === 0) throw notFound("Transaction not found");
    await audit(pool, request, "transaction.delete", "transaction", id, { removed: result.removed });
    return { ok: true, removed: result.removed, undoId: result.undoId, hadFile: result.hadFile };
  });

  /** Puts back what a delete removed, as it was. Only within 30 days, only once, only into accounts that still exist. */
  app.post("/undo-delete", async (request) => {
    const a = requireWriter(request);
    const { undoId } = z.object({ undoId: Uuid }).parse(request.body);
    const restored = await withTransaction(pool, async (client) => {
      const got = await client.query<{ payload: { transactions: Record<string, unknown>[]; tags: Record<string, unknown>[]; splits: Record<string, unknown>[] } }>(
        "SELECT payload FROM transaction_trash WHERE id = $1 AND household_id = $2 AND deleted_at > now() - interval '30 days' FOR UPDATE",
        [undoId, a.householdId],
      );
      const p = got.rows[0]?.payload;
      if (!p) throw notFound("There is nothing to undo, or it was too long ago");
      // every account the rows belong to must still exist and be one this person may change
      const accounts = [...new Set(p.transactions.map((t) => String(t.account_id)))];
      const ok = await client.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM accounts WHERE id = ANY($1::uuid[]) AND household_id = $2 AND acct_editable(id, $3)",
        [accounts, a.householdId, a.userId],
      );
      if ((ok.rows[0]?.n ?? 0) !== accounts.length) throw conflict("The account this belonged to is gone or is no longer yours to change");
      for (const [table, rows] of [["transactions", p.transactions], ["transaction_tags", p.tags], ["transaction_splits", p.splits]] as const) {
        if (rows.length === 0) continue;
        const cols = await client.query<{ column_name: string }>(
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position",
          [table],
        );
        const list = cols.rows.map((c) => `"${c.column_name}"`).join(", ");
        try {
          await client.query(`INSERT INTO ${table} (${list}) SELECT ${list} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(rows)]);
        } catch (err) {
          if ((err as { code?: string }).code === "23505") throw conflict("The same transaction has been added again since, so it cannot be put back");
          throw err;
        }
      }
      // a delete that is undone is no longer a decision to keep it out
      await client.query(
        `DELETE FROM transaction_tombstones t USING jsonb_to_recordset($1::jsonb) AS x(account_id uuid, external_key text)
          WHERE t.account_id = x.account_id AND t.external_key = x.external_key`,
        [JSON.stringify(p.transactions)],
      );
      await client.query("DELETE FROM transaction_trash WHERE id = $1", [undoId]);
      return p.transactions.length;
    });
    await audit(pool, request, "transaction.restore", "transaction", undoId, { restored });
    return { ok: true, restored };
  });

  /** Move money between two of the household's own accounts: two linked legs, excluded from income/expense. */
  app.post("/transfers", async (request, reply) => {
    const a = requireWriter(request);
    const Amount = z
      .string()
      .regex(/^\d{1,16}$/)
      .refine((s) => (safeBigInt(s) ?? 0n) > 0n, "Amount must be positive");
    const input = z
      .object({
        fromAccountId: Uuid,
        toAccountId: Uuid,
        postedOn: IsoDateString,
        amountMinor: Amount,
        /** What arrives, when the two accounts are in different currencies. */
        toAmountMinor: Amount.optional(),
        /** A fee the source account charged for the transfer, booked as its own expense. */
        feeMinor: z
          .string()
          .regex(/^\d{1,16}$/)
          .optional(),
        memo: z.string().max(500).default(""),
      })
      .parse(request.body);
    if (input.fromAccountId === input.toAccountId) throw badRequest("Choose two different accounts");
    const found = await pool.query<{ id: string; kind: string; currency: string }>(
      `SELECT id, kind, trim(currency) AS currency FROM accounts
        WHERE household_id = $1 AND id = ANY($2::uuid[]) AND acct_editable(id, $3)`,
      [a.householdId, [input.fromAccountId, input.toAccountId], a.userId],
    );
    if (found.rowCount !== 2) throw badRequest("One of those accounts does not exist");
    const from = found.rows.find((r) => r.id === input.fromAccountId) as { kind: string; currency: string };
    const to = found.rows.find((r) => r.id === input.toAccountId) as { kind: string; currency: string };
    if (from.currency !== to.currency && !input.toAmountMinor) {
      throw badRequest(
        `These accounts use different currencies: enter the amount that arrives in ${to.currency}`,
      );
    }
    const received = from.currency === to.currency ? input.amountMinor : (input.toAmountMinor as string);

    const group = await withTransaction(pool, async (client) => {
      const cat = await client.query<{ id: string }>(
        "SELECT id FROM categories WHERE household_id = $1 AND kind = 'transfer' ORDER BY created_at LIMIT 1",
        [a.householdId],
      );
      const categoryId = cat.rows[0]?.id ?? null;
      const outKind = transferKindFor(to.kind, from.kind);
      const ins = async (accountId: string, amount: string, kind: string) => {
        const r = await client.query<{ id: string }>(
          `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, category_id,
                                     is_transfer, kind, categorized_by, created_by)
           VALUES ($1,$2,$3,$4,'Transfer',$5,$6,true,$7,'user',$8) RETURNING id`,
          [a.householdId, accountId, input.postedOn, amount, input.memo, categoryId, kind, a.userId],
        );
        return r.rows[0]?.id as string;
      };
      const outflowId = await ins(input.fromAccountId, `-${input.amountMinor}`, outKind);
      const inflowId = await ins(input.toAccountId, received, "standard");
      const t = await client.query<{ id: string }>(
        `INSERT INTO transfers (household_id, inflow_transaction_id, outflow_transaction_id, status, source)
         VALUES ($1,$2,$3,'confirmed','manual') RETURNING id`,
        [a.householdId, inflowId, outflowId],
      );
      const gid = t.rows[0]?.id as string;
      await client.query("UPDATE transactions SET transfer_group = $1 WHERE id = ANY($2::uuid[])", [
        gid,
        [inflowId, outflowId],
      ]);
      if (input.feeMinor && (safeBigInt(input.feeMinor) ?? 0n) > 0n) {
        await client.query(
          `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, categorized_by, created_by)
           VALUES ($1,$2,$3,$4,'Transfer fee',$5,'',$6)`,
          [a.householdId, input.fromAccountId, input.postedOn, `-${input.feeMinor}`, input.memo, a.userId],
        );
      }
      return gid;
    });
    await audit(pool, request, "transfer.create", "transfer", group);
    return reply.status(201).send({ transferGroup: group });
  });

  app.post("/bulk-categorize", async (request) => {
    const a = requireWriter(request);
    const input = z
      .object({ ids: z.array(Uuid).min(1).max(500), categoryId: Uuid.nullable() })
      .parse(request.body);
    let kind = "transfer"; // no category to set: nothing to fit
    if (input.categoryId) {
      const c = await pool.query<{ kind: string }>(
        "SELECT kind FROM categories WHERE id = $1 AND household_id = $2",
        [input.categoryId, a.householdId],
      );
      if (!c.rowCount) throw badRequest("That category does not exist");
      kind = c.rows[0]?.kind as string;
    }
    // rows the category does not fit are left as they were
    const res = await pool.query(
      `UPDATE transactions SET category_id = $1, categorized_by = $2, updated_at = now(),
              locked_attrs = (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM unnest(locked_attrs || ARRAY['category']::text[]) x)
        WHERE household_id = $3 AND id = ANY($4::uuid[]) AND NOT is_transfer AND acct_editable(account_id, $5)
          AND ($6 = 'transfer' OR amount_minor = 0 OR ($6 = 'income' AND amount_minor > 0) OR ($6 = 'expense' AND amount_minor < 0))`,
      [input.categoryId, input.categoryId ? "user" : "", a.householdId, input.ids, a.userId, kind],
    );
    if (input.categoryId && (res.rowCount ?? 0) > 0) {
      await learnFromCorrections(pool, {
        userId: a.userId,
        householdId: a.householdId,
        ids: input.ids,
        categoryId: input.categoryId,
        secret: app.config.FIELD_ENCRYPTION_KEY ?? "",
      });
    }
    // the rest of each payee follows the choice, in one step that can be undone
    const carried =
      input.categoryId && (res.rowCount ?? 0) > 0 && a.settings.carryCategoryToSamePayee
        ? await carryToSame(pool, { householdId: a.householdId, userId: a.userId, ids: input.ids, categoryId: input.categoryId, secret: app.config.FIELD_ENCRYPTION_KEY ?? "" })
        : { batchId: null, changed: 0, label: "" };
    await audit(pool, request, "transaction.bulk_categorize", "transaction", "", { count: res.rowCount, alsoChanged: carried.changed });
    return { updated: res.rowCount, alsoChanged: carried.changed, batchId: carried.batchId, label: carried.label };
  });

  /** Categorise what is still blank, using everything the app knows: the same answer an import gets. */
  app.post("/auto-categorise", async (request) => {
    const a = requireWriter(request);
    const done = await autoCategoriseStored(pool, { householdId: a.householdId, userId: a.userId, secret: app.config.FIELD_ENCRYPTION_KEY ?? "", ids: null });
    await audit(pool, request, "transaction.auto_categorise", "transaction", "", { categorised: done.categorised });
    return done;
  });

  app.post("/apply-rules", async (request) => {
    const a = requireWriter(request);
    const changed = await applyRulesToUncategorized(pool, a.householdId);
    await audit(pool, request, "rules.apply", "rule", "", { changed });
    return { categorized: changed };
  });
}
