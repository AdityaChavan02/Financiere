/** Transfers: list, link by hand, auto-match, confirm, reject (remembered) and unlink. */
import { todayIn, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { notFound } from "../errors.js";
import { autoMatchTransfers, linkTransfer, unlinkTransfer } from "../transfers-service.js";

export async function transferRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const q = z.object({ status: z.enum(["pending", "confirmed"]).optional() }).parse(request.query);
    const { rows } = await pool.query(
      `SELECT x.id, x.status, x.source, to_char(x.created_at, 'YYYY-MM-DD') AS "createdOn",
              i.id AS "inflowId", o.id AS "outflowId",
              ia.name AS "toAccount", oa.name AS "fromAccount",
              trim(ia.currency) AS "toCurrency", trim(oa.currency) AS "fromCurrency",
              i.amount_minor::text AS "inflowMinor", (-o.amount_minor)::text AS "outflowMinor",
              to_char(i.posted_on,'YYYY-MM-DD') AS "inflowDate", to_char(o.posted_on,'YYYY-MM-DD') AS "outflowDate",
              o.kind AS "kind"
         FROM transfers x
         JOIN transactions i ON i.id = x.inflow_transaction_id
         JOIN transactions o ON o.id = x.outflow_transaction_id
         JOIN accounts ia ON ia.id = i.account_id
         JOIN accounts oa ON oa.id = o.account_id
        WHERE x.household_id = $1 ${q.status ? "AND x.status = $2" : ""}
          AND ($${q.status ? 3 : 2}::uuid IS NULL OR i.account_id IS NULL OR i.account_id IN (SELECT visible_accounts($${q.status ? 3 : 2}::uuid))) AND ($${q.status ? 3 : 2}::uuid IS NULL OR o.account_id IS NULL OR o.account_id IN (SELECT visible_accounts($${q.status ? 3 : 2}::uuid)))
        ORDER BY CASE x.status WHEN 'pending' THEN 0 ELSE 1 END, o.posted_on DESC LIMIT 300`,
      q.status ? [a.householdId, q.status, a.userId] : [a.householdId, a.userId],
    );
    const pending = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM transfers x
         JOIN transactions i ON i.id = x.inflow_transaction_id
         JOIN transactions o ON o.id = x.outflow_transaction_id
        WHERE x.household_id = $1 AND x.status = 'pending'
          AND ($2::uuid IS NULL OR i.account_id IS NULL OR i.account_id IN (SELECT visible_accounts($2::uuid))) AND ($2::uuid IS NULL OR o.account_id IS NULL OR o.account_id IN (SELECT visible_accounts($2::uuid)))`,
      [a.householdId, a.userId],
    );
    return { transfers: rows, pendingCount: Number(pending.rows[0]?.n ?? 0) };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const body = z.object({ inflowTransactionId: Uuid, outflowTransactionId: Uuid }).parse(request.body);
    await assertEditable(pool, a.householdId, a.userId, [
      body.inflowTransactionId,
      body.outflowTransactionId,
    ]);
    const id = await withTransaction(pool, (db) =>
      linkTransfer(db, a.householdId, body.inflowTransactionId, body.outflowTransactionId, {
        source: "manual",
        status: "confirmed",
        today: todayIn(a.settings.timezone),
      }),
    );
    await audit(pool, request, "transfer.link", "transfer", id);
    return reply.status(201).send({ id });
  });

  app.post("/auto-match", async (request) => {
    const a = requireWriter(request);
    const body = z.object({ accountId: Uuid.optional() }).parse(request.body ?? {});
    const res = await autoMatchTransfers(pool, a.householdId, todayIn(a.settings.timezone), body.accountId);
    await audit(
      pool,
      request,
      "transfer.auto_match",
      "transfer",
      "",
      res as unknown as Record<string, unknown>,
    );
    return res;
  });

  app.post<{ Params: { id: string } }>("/:id/confirm", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    await assertTransferEditable(pool, a.householdId, a.userId, id);
    const res = await pool.query(
      "UPDATE transfers SET status = 'confirmed' WHERE id = $1 AND household_id = $2 AND status = 'pending'",
      [id, a.householdId],
    );
    if (!res.rowCount) throw notFound("That transfer is not waiting for confirmation");
    return { ok: true };
  });

  /** "These are not a transfer": unlink and remember, so the pair is never proposed again. */
  app.post<{ Params: { id: string } }>("/:id/reject", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    await assertTransferEditable(pool, a.householdId, a.userId, id);
    const t = await withTransaction(pool, async (db) => {
      const gone = await unlinkTransfer(db, a.householdId, id);
      if (!gone) return null;
      await db.query(
        `INSERT INTO rejected_transfers (household_id, inflow_transaction_id, outflow_transaction_id)
         VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
        [a.householdId, gone.inflow, gone.outflow],
      );
      return gone;
    });
    if (!t) throw notFound("Transfer not found");
    await audit(pool, request, "transfer.reject", "transfer", id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    await assertTransferEditable(pool, a.householdId, a.userId, id);
    const t = await withTransaction(pool, (db) => unlinkTransfer(db, a.householdId, id));
    if (!t) throw notFound("Transfer not found");
    await audit(pool, request, "transfer.unlink", "transfer", id);
    return { ok: true };
  });

  /** Possible counterparts for one transaction, so a person can link a transfer by hand. */
  app.get<{ Params: { id: string } }>("/candidates/:id", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const { rows } = await pool.query(
      `SELECT c.id, c.payee, to_char(c.posted_on,'YYYY-MM-DD') AS "postedOn", c.amount_minor::text AS "amountMinor",
              ca.name AS "accountName", trim(ca.currency) AS currency
         FROM transactions t
         JOIN transactions c ON c.household_id = t.household_id AND c.account_id <> t.account_id
              AND sign(c.amount_minor) = -sign(t.amount_minor)
              AND abs(c.posted_on - t.posted_on) <= $4::int AND NOT c.is_transfer AND NOT c.is_split
         JOIN accounts ca ON ca.id = c.account_id
        WHERE t.id = $1 AND t.household_id = $2 AND NOT t.is_transfer
          AND ($3::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($3::uuid))) AND ($3::uuid IS NULL OR c.account_id IS NULL OR c.account_id IN (SELECT visible_accounts($3::uuid)))
        ORDER BY (abs(c.amount_minor) = abs(t.amount_minor)) DESC, abs(c.posted_on - t.posted_on), c.posted_on DESC
        LIMIT 20`,
      [id, a.householdId, a.userId, a.settings.transferMatchDays * 2],
    );
    return { candidates: rows };
  });
}

/** Every named transaction must be in this household and in an account this person may change. */
async function assertEditable(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: { ok: boolean }[] }> },
  householdId: string,
  userId: string,
  ids: string[],
): Promise<void> {
  const { rows } = await db.query(
    `SELECT acct_editable(account_id, $3) AS ok FROM transactions
      WHERE household_id = $1 AND id = ANY($2::uuid[])`,
    [householdId, ids, userId],
  );
  if (rows.length !== new Set(ids).size || rows.some((r) => !r.ok)) throw notFound("Transaction not found");
}

async function assertTransferEditable(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: { ok: boolean }[] }> },
  householdId: string,
  userId: string,
  transferId: string,
): Promise<void> {
  const { rows } = await db.query(
    `SELECT (acct_editable(i.account_id, $3) AND acct_editable(o.account_id, $3)) AS ok
       FROM transfers x
       JOIN transactions i ON i.id = x.inflow_transaction_id
       JOIN transactions o ON o.id = x.outflow_transaction_id
      WHERE x.id = $2 AND x.household_id = $1`,
    [householdId, transferId, userId],
  );
  if (!rows[0]?.ok) throw notFound("Transfer not found");
}
