/**
 * Refunds and reversals matched to the purchase they undo, and rows an import may have brought in twice.
 * The app suggests; these routes are where a person says yes or no, and only a yes changes a figure.
 */
import { safeBigInt, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";
import { refundRoom } from "../statement-reality-service.js";

const IdParam = z.object({ id: Uuid });

interface TxBrief {
  id: string;
  accountId: string;
  postedOn: string;
  payee: string;
  memo: string;
  amountMinor: string;
}

const BRIEF = (alias: string, prefix: string) =>
  `${alias}.id AS ${prefix}_id, ${alias}.account_id AS ${prefix}_account, to_char(${alias}.posted_on,'YYYY-MM-DD') AS ${prefix}_on,
   ${alias}.payee AS ${prefix}_payee, ${alias}.memo AS ${prefix}_memo, ${alias}.amount_minor::text AS ${prefix}_amount`;

function brief(r: Record<string, unknown>, prefix: string): TxBrief {
  return {
    id: r[`${prefix}_id`] as string,
    accountId: r[`${prefix}_account`] as string,
    postedOn: r[`${prefix}_on`] as string,
    payee: r[`${prefix}_payee`] as string,
    memo: r[`${prefix}_memo`] as string,
    amountMinor: r[`${prefix}_amount`] as string,
  };
}

export async function statementRealityRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  // ================================================================ refunds
  app.get("/api/refunds", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT l.id, l.state, l.reason, l.amount_minor::text AS link_amount,
              ${BRIEF("f", "refund")}, ${BRIEF("o", "orig")}
         FROM refund_links l
         JOIN transactions f ON f.id = l.refund_tx_id
         JOIN transactions o ON o.id = l.original_tx_id
        WHERE l.household_id = $1 AND l.state IN ('suggested','confirmed')
          AND ($2::uuid IS NULL OR f.account_id IS NULL OR f.account_id IN (SELECT visible_accounts($2::uuid))) AND ($2::uuid IS NULL OR o.account_id IS NULL OR o.account_id IN (SELECT visible_accounts($2::uuid)))
        ORDER BY l.state = 'suggested' DESC, f.posted_on DESC LIMIT 200`,
      [a.householdId, a.userId],
    );
    const shape = (r: Record<string, unknown>) => ({
      id: r.id as string,
      state: r.state as string,
      reason: r.reason as string,
      amountMinor: r.link_amount as string,
      refund: brief(r, "refund"),
      original: brief(r, "orig"),
    });
    return {
      suggested: rows.filter((r) => r.state === "suggested").map(shape),
      confirmed: rows.filter((r) => r.state === "confirmed").map(shape),
    };
  });

  async function loadLink(householdId: string, userId: string, id: string) {
    const { rows } = await pool.query<{
      id: string;
      refund_tx_id: string;
      original_tx_id: string;
      amount: string;
      state: string;
    }>(
      `SELECT l.id, l.refund_tx_id, l.original_tx_id, l.amount_minor::text AS amount, l.state
         FROM refund_links l
         JOIN transactions f ON f.id = l.refund_tx_id AND acct_editable(f.account_id, $3)
         JOIN transactions o ON o.id = l.original_tx_id AND acct_editable(o.account_id, $3)
        WHERE l.id = $1 AND l.household_id = $2`,
      [id, householdId, userId],
    );
    const l = rows[0];
    if (!l) throw notFound("That match");
    return l;
  }

  app.post<{ Params: { id: string } }>("/api/refunds/:id/confirm", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const l = await loadLink(a.householdId, a.userId, id);
    const room = await refundRoom(pool, l.original_tx_id, l.refund_tx_id, l.id);
    const amount = BigInt(l.amount);
    if (amount > room.originalLeft || amount > room.refundLeft)
      throw badRequest("Part of this is already matched elsewhere, so it no longer fits");
    await pool.query("UPDATE refund_links SET state = 'confirmed', decided_at = now() WHERE id = $1", [id]);
    await audit(pool, request, "refund.confirm", "refund_link", id);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/refunds/:id/reject", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    await loadLink(a.householdId, a.userId, id);
    await pool.query("UPDATE refund_links SET state = 'rejected', decided_at = now() WHERE id = $1", [id]);
    await audit(pool, request, "refund.reject", "refund_link", id);
    return { ok: true };
  });

  /** Take a confirmed match apart: the refund goes back to being money received. */
  app.delete<{ Params: { id: string } }>("/api/refunds/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    await loadLink(a.householdId, a.userId, id);
    await pool.query("UPDATE refund_links SET state = 'rejected', decided_at = now() WHERE id = $1", [id]);
    await audit(pool, request, "refund.unlink", "refund_link", id);
    return { ok: true };
  });

  /** Match a credit to a purchase by hand. */
  app.post("/api/refunds", async (request, reply) => {
    const a = requireWriter(request);
    const body = z
      .object({ refundTxId: Uuid, originalTxId: Uuid, amountMinor: z.string().max(20).optional() })
      .parse(request.body);
    const { rows } = await pool.query<{ refund: string; original: string }>(
      `SELECT (SELECT amount_minor FROM transactions WHERE id = $1 AND household_id = $3 AND acct_editable(account_id, $4)
                 AND amount_minor > 0 AND NOT is_transfer AND NOT is_split)::text AS refund,
              (SELECT amount_minor FROM transactions WHERE id = $2 AND household_id = $3 AND acct_editable(account_id, $4)
                 AND amount_minor < 0 AND NOT is_transfer AND NOT is_split)::text AS original`,
      [body.refundTxId, body.originalTxId, a.householdId, a.userId],
    );
    if (!rows[0]?.refund)
      throw badRequest("The refund must be a credit you can edit, and not a split or a transfer");
    if (!rows[0]?.original)
      throw badRequest("The purchase must be a payment you can edit, and not a split or a transfer");
    const room = await refundRoom(pool, body.originalTxId, body.refundTxId, null);
    const most = room.originalLeft < room.refundLeft ? room.originalLeft : room.refundLeft;
    const amount = body.amountMinor ? safeBigInt(body.amountMinor) : most;
    if (amount === null || amount <= 0n) throw badRequest("Enter an amount above zero");
    if (amount > most) throw badRequest("That is more than the purchase or the refund has left");
    const ins = await pool.query<{ id: string }>(
      `INSERT INTO refund_links (household_id, refund_tx_id, original_tx_id, amount_minor, state, reason, decided_at)
       VALUES ($1,$2,$3,$4,'confirmed','matched by you', now())
       ON CONFLICT (refund_tx_id, original_tx_id)
         DO UPDATE SET state = 'confirmed', amount_minor = EXCLUDED.amount_minor, decided_at = now(), reason = 'matched by you'
       RETURNING id`,
      [a.householdId, body.refundTxId, body.originalTxId, amount.toString()],
    );
    const id = ins.rows[0]?.id as string;
    await audit(pool, request, "refund.link", "refund_link", id);
    return reply.status(201).send({ id });
  });

  // ================================================================ rows an import may have brought in twice
  app.get("/api/import/duplicates", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT d.id, d.batch_id, d.reason, d.strong, b.filename, to_char(b.created_at,'YYYY-MM-DD') AS imported_on,
              ${BRIEF("n", "new")}, ${BRIEF("e", "old")}
         FROM import_duplicates d
         JOIN transactions n ON n.id = d.new_tx_id
         JOIN transactions e ON e.id = d.existing_tx_id
         LEFT JOIN import_batches b ON b.id = d.batch_id
        WHERE d.household_id = $1 AND d.state = 'open'
          AND ($2::uuid IS NULL OR n.account_id IS NULL OR n.account_id IN (SELECT visible_accounts($2::uuid))) AND ($2::uuid IS NULL OR e.account_id IS NULL OR e.account_id IN (SELECT visible_accounts($2::uuid)))
        ORDER BY b.created_at DESC NULLS LAST, n.posted_on DESC, d.id LIMIT 500`,
      [a.householdId, a.userId],
    );
    const groups = new Map<
      string,
      {
        batchId: string | null;
        filename: string;
        importedOn: string | null;
        strongCount: number;
        items: { id: string; strong: boolean; reason: string; added: TxBrief; held: TxBrief }[];
      }
    >();
    for (const r of rows) {
      const key = (r.batch_id as string | null) ?? "none";
      const g = groups.get(key) ?? {
        batchId: r.batch_id as string | null,
        filename: (r.filename as string | null) ?? "",
        importedOn: r.imported_on as string | null,
        strongCount: 0,
        items: [],
      };
      if (r.strong) g.strongCount++;
      g.items.push({
        id: r.id as string,
        strong: r.strong as boolean,
        reason: r.reason as string,
        added: brief(r, "new"),
        held: brief(r, "old"),
      });
      groups.set(key, g);
    }
    return { groups: [...groups.values()], total: rows.length };
  });

  const Action = z.enum(["keep", "remove"]);

  /** Decide one pair. "remove" deletes the newly imported copy; "keep" says they are different events. */
  async function decide(householdId: string, userId: string, ids: string[], action: "keep" | "remove") {
    if (ids.length === 0) return 0;
    if (action === "keep") {
      const r = await pool.query(
        `UPDATE import_duplicates d SET state = 'kept', decided_at = now()
          WHERE d.id = ANY($1::uuid[]) AND d.household_id = $2 AND d.state = 'open'
            AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = d.new_tx_id AND acct_editable(t.account_id, $3))`,
        [ids, householdId, userId],
      );
      return r.rowCount ?? 0;
    }
    // the new copies go; each is a row this person may edit, in this household
    const r = await pool.query(
      `DELETE FROM transactions t
        WHERE t.household_id = $2 AND acct_editable(t.account_id, $3)
          AND t.id IN (SELECT new_tx_id FROM import_duplicates WHERE id = ANY($1::uuid[]) AND household_id = $2 AND state = 'open')`,
      [ids, householdId, userId],
    );
    return r.rowCount ?? 0;
  }

  app.post<{ Params: { id: string; action: string } }>(
    "/api/import/duplicates/:id/:action",
    async (request) => {
      const a = requireWriter(request);
      const { id } = IdParam.parse({ id: request.params.id });
      const action = Action.parse(request.params.action);
      const n = await decide(a.householdId, a.userId, [id], action);
      if (n === 0) throw notFound("That pair");
      await audit(pool, request, `import.duplicate.${action}`, "import_duplicate", id);
      return { ok: true };
    },
  );

  /** Decide every open pair from one import at once; `onlyStrong` leaves the unsure ones for a closer look. */
  app.post<{ Params: { batchId: string; action: string } }>(
    "/api/import/duplicates/batch/:batchId/:action",
    async (request) => {
      const a = requireWriter(request);
      const batchId = Uuid.parse(request.params.batchId);
      const action = Action.parse(request.params.action);
      const body = z.object({ onlyStrong: z.boolean().default(false) }).parse(request.body ?? {});
      const open = await pool.query<{ id: string }>(
        `SELECT id FROM import_duplicates WHERE household_id = $1 AND batch_id = $2 AND state = 'open'
            AND ($3::boolean IS FALSE OR strong)`,
        [a.householdId, batchId, body.onlyStrong],
      );
      const n = await decide(
        a.householdId,
        a.userId,
        open.rows.map((r) => r.id),
        action,
      );
      await audit(pool, request, `import.duplicate.batch.${action}`, "import_batch", batchId, { count: n });
      return { decided: n };
    },
  );
}
