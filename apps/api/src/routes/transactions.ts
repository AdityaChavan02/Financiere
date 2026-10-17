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
  transferKindFor,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { applyRulesToUncategorized, runRules } from "../rules-service.js";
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
      const c = await pool.query("SELECT 1 FROM categories WHERE id = $1 AND household_id = $2", [
        categoryId,
        a.householdId,
      ]);
      if (!c.rowCount) throw badRequest("That category does not exist");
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
    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if (patch.postedOn !== undefined) push("posted_on", patch.postedOn);
    if (patch.amountMinor !== undefined) push("amount_minor", patch.amountMinor);
    if (patch.payee !== undefined) push("payee", patch.payee);
    if (patch.memo !== undefined) push("memo", patch.memo);
    if (patch.categoryId !== undefined) {
      if (patch.categoryId) {
        const c = await pool.query("SELECT 1 FROM categories WHERE id = $1 AND household_id = $2", [
          patch.categoryId,
          a.householdId,
        ]);
        if (!c.rowCount) throw badRequest("That category does not exist");
      }
      push("category_id", patch.categoryId);
      sets.push(`categorized_by = '${patch.categoryId ? "user" : ""}'`);
    }
    if (patch.merchantId !== undefined) push("merchant_id", patch.merchantId);
    if (patch.notes !== undefined) push("notes", patch.notes);
    if (patch.excluded !== undefined) push("excluded", patch.excluded);
    if (patch.kind !== undefined) push("kind", patch.kind);
    if (patch.state !== undefined) push("state", patch.state);
    if (sets.length === 0 && patch.tagIds === undefined) return { ok: true };
    await assertOwned(pool, a.householdId, patch.tagIds, patch.merchantId);
    const lockNow: string[] = [];
    if (patch.categoryId !== undefined) lockNow.push("'category'");
    if (patch.merchantId !== undefined) lockNow.push("'merchant'");
    if (patch.tagIds !== undefined) lockNow.push("'tags'");
    if (patch.payee !== undefined) lockNow.push("'payee'");
    if (patch.excluded !== undefined) lockNow.push("'excluded'");
    if (patch.kind !== undefined) lockNow.push("'kind'");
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
    const found = await withTransaction(pool, async (db) => {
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
      if (patch.tagIds !== undefined) {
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
    if (!found) throw notFound("Transaction not found");
    await audit(pool, request, "transaction.update", "transaction", id, { fields: Object.keys(patch) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    // deleting one leg of a transfer removes both legs, so the books never hold half a transfer
    // every leg must be one this person may change, otherwise nothing is removed
    const legs = await pool.query<{ editable: boolean }>(
      `SELECT acct_editable(account_id, $3) AS editable FROM transactions
        WHERE household_id = $2 AND (id = $1 OR transfer_group = (SELECT transfer_group FROM transactions WHERE id = $1 AND household_id = $2))`,
      [id, a.householdId, a.userId],
    );
    if (legs.rows.length === 0 || legs.rows.some((l) => !l.editable)) throw notFound("Transaction not found");
    const res = await pool.query(
      `DELETE FROM transactions
        WHERE household_id = $2 AND (id = $1 OR transfer_group = (SELECT transfer_group FROM transactions WHERE id = $1 AND household_id = $2))`,
      [id, a.householdId],
    );
    if (res.rowCount === 0) throw notFound("Transaction not found");
    await audit(pool, request, "transaction.delete", "transaction", id, { removed: res.rowCount });
    return { ok: true, removed: res.rowCount };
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
    if (input.categoryId) {
      const c = await pool.query("SELECT 1 FROM categories WHERE id = $1 AND household_id = $2", [
        input.categoryId,
        a.householdId,
      ]);
      if (!c.rowCount) throw badRequest("That category does not exist");
    }
    const res = await pool.query(
      `UPDATE transactions SET category_id = $1, categorized_by = $2, updated_at = now(),
              locked_attrs = (SELECT COALESCE(array_agg(DISTINCT x), '{}') FROM unnest(locked_attrs || ARRAY['category']::text[]) x)
        WHERE household_id = $3 AND id = ANY($4::uuid[]) AND NOT is_transfer AND acct_editable(account_id, $5)`,
      [input.categoryId, input.categoryId ? "user" : "", a.householdId, input.ids, a.userId],
    );
    await audit(pool, request, "transaction.bulk_categorize", "transaction", "", { count: res.rowCount });
    return { updated: res.rowCount };
  });

  app.post("/apply-rules", async (request) => {
    const a = requireWriter(request);
    const changed = await applyRulesToUncategorized(pool, a.householdId);
    await audit(pool, request, "rules.apply", "rule", "", { changed });
    return { categorized: changed };
  });
}
