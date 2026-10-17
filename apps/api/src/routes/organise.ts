/**
 * Organising transactions: tags, merchants, splits and receipts.
 *
 * Mirrors what Sure does (see docs/sure-audit/001-organise.md) with these deliberate differences:
 *  - names are unique per household case-insensitively, enforced by an index, not by a lookup;
 *  - a split is a category breakdown of ONE payment, so account balances never double count it;
 *  - attachments are encrypted at rest and typed by their bytes, like family documents.
 */
import { randomUUID } from "node:crypto";
import { MerchantInput, SplitInput, safeBigInt, TagInput, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, HttpError, notFound } from "../errors.js";
import { sniffMime } from "./documents.js";

const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "application/pdf"]);

/** Postgres unique-violation -> a friendly 409 instead of a 500. */
function duplicate(err: unknown, what: string): never {
  if ((err as { code?: string }).code === "23505")
    throw new HttpError(409, "duplicate", `A ${what} with that name already exists`);
  throw err;
}

export async function tagRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT g.id, g.name, g.color, count(tt.transaction_id)::int AS "usedCount"
         FROM tags g LEFT JOIN transaction_tags tt ON tt.tag_id = g.id
        WHERE g.household_id = $1 GROUP BY g.id ORDER BY lower(g.name)`,
      [a.householdId],
    );
    return { tags: rows };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = TagInput.parse(request.body);
    try {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO tags (household_id, name, color) VALUES ($1,$2,$3) RETURNING id",
        [a.householdId, input.name, input.color],
      );
      const id = rows[0]?.id as string;
      await audit(pool, request, "tag.create", "tag", id);
      return reply.status(201).send({ id });
    } catch (err) {
      return duplicate(err, "tag");
    }
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const input = TagInput.partial().parse(request.body);
    try {
      const res = await pool.query(
        "UPDATE tags SET name = COALESCE($3, name), color = COALESCE($4, color) WHERE id = $1 AND household_id = $2",
        [id, a.householdId, input.name ?? null, input.color ?? null],
      );
      if (!res.rowCount) throw notFound("Tag not found");
    } catch (err) {
      if (err instanceof HttpError) throw err;
      duplicate(err, "tag");
    }
    return { ok: true };
  });

  /** Delete a tag; with `moveTo`, its transactions get the replacement tag first (Sure's replace_and_destroy). */
  app.delete<{ Params: { id: string }; Querystring: { moveTo?: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const moveTo = request.query.moveTo ? Uuid.parse(request.query.moveTo) : null;
    if (moveTo === id) throw badRequest("Choose a different tag to move transactions to");
    await withTransaction(pool, async (db) => {
      const own = await db.query("SELECT 1 FROM tags WHERE id = $1 AND household_id = $2", [
        id,
        a.householdId,
      ]);
      if (!own.rowCount) throw notFound("Tag not found");
      if (moveTo) {
        const target = await db.query("SELECT 1 FROM tags WHERE id = $1 AND household_id = $2", [
          moveTo,
          a.householdId,
        ]);
        if (!target.rowCount) throw badRequest("The replacement tag does not exist");
        await db.query(
          `INSERT INTO transaction_tags (transaction_id, tag_id)
           SELECT transaction_id, $2 FROM transaction_tags WHERE tag_id = $1 ON CONFLICT DO NOTHING`,
          [id, moveTo],
        );
      }
      await db.query("DELETE FROM tags WHERE id = $1", [id]);
    });
    await audit(pool, request, "tag.delete", "tag", id);
    return { ok: true };
  });
}

export async function merchantRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT m.id, m.name, m.color, m.website_url AS "websiteUrl", count(t.id)::int AS "usedCount"
         FROM merchants m
         LEFT JOIN transactions t ON t.merchant_id = m.id AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))
        WHERE m.household_id = $1 GROUP BY m.id ORDER BY lower(m.name)`,
      [a.householdId, a.userId],
    );
    return { merchants: rows };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = MerchantInput.parse(request.body);
    try {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO merchants (household_id, name, color, website_url) VALUES ($1,$2,$3,$4) RETURNING id",
        [a.householdId, input.name, input.color, input.websiteUrl],
      );
      const id = rows[0]?.id as string;
      await audit(pool, request, "merchant.create", "merchant", id);
      return reply.status(201).send({ id });
    } catch (err) {
      return duplicate(err, "merchant");
    }
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const input = MerchantInput.partial().parse(request.body);
    try {
      const res = await pool.query(
        `UPDATE merchants SET name = COALESCE($3, name), color = COALESCE($4, color),
                website_url = COALESCE($5, website_url) WHERE id = $1 AND household_id = $2`,
        [id, a.householdId, input.name ?? null, input.color ?? null, input.websiteUrl ?? null],
      );
      if (!res.rowCount) throw notFound("Merchant not found");
    } catch (err) {
      if (err instanceof HttpError) throw err;
      duplicate(err, "merchant");
    }
    return { ok: true };
  });

  /** Delete a merchant; its transactions simply lose the link (they are never deleted). */
  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const res = await pool.query("DELETE FROM merchants WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!res.rowCount) throw notFound("Merchant not found");
    await audit(pool, request, "merchant.delete", "merchant", id);
    return { ok: true };
  });

  /**
   * Create merchants from the payees already in the ledger and link the matching transactions.
   * Rows a person has linked by hand are left alone. Safe to run repeatedly.
   */
  app.post("/from-payees", async (request) => {
    const a = requireWriter(request);
    const out = await withTransaction(pool, async (db) => {
      const created = await db.query(
        `INSERT INTO merchants (household_id, name)
         SELECT $1, min(payee) FROM transactions
          WHERE household_id = $1 AND payee <> '' AND merchant_id IS NULL AND NOT is_transfer
          GROUP BY lower(payee) HAVING count(*) >= 2
         ON CONFLICT DO NOTHING`,
        [a.householdId],
      );
      const linked = await db.query(
        `UPDATE transactions t SET merchant_id = m.id
           FROM merchants m
          WHERE t.household_id = $1 AND m.household_id = $1 AND t.merchant_id IS NULL
            AND t.payee <> '' AND lower(t.payee) = lower(m.name)`,
        [a.householdId],
      );
      return { created: created.rowCount ?? 0, linked: linked.rowCount ?? 0 };
    });
    await audit(pool, request, "merchant.from_payees", "merchant", "", out);
    return out;
  });
}

export async function transactionExtraRoutes(app: FastifyInstance): Promise<void> {
  const { pool, cipher, blobs } = app;

  /** The transaction, if it is in this household and in an account this person may see (or change). */
  async function ownTransaction(householdId: string, id: string, userId: string, edit = false) {
    const { rows } = await pool.query<{ id: string; amount_minor: string; is_transfer: boolean }>(
      `SELECT id, amount_minor::text, is_transfer FROM transactions
        WHERE id = $1 AND household_id = $2
          AND ${edit ? "acct_editable" : "acct_visible"}(account_id, $3)`,
      [id, householdId, userId],
    );
    const t = rows[0];
    if (!t) throw notFound("Transaction not found");
    return t;
  }

  // ---------------------------------------------------------------- splits
  app.get<{ Params: { id: string } }>("/:id/splits", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    await ownTransaction(a.householdId, id, a.userId);
    const { rows } = await pool.query(
      `SELECT id, amount_minor::text AS "amountMinor", category_id AS "categoryId", memo
         FROM transaction_splits WHERE transaction_id = $1 ORDER BY id`,
      [id],
    );
    return { splits: rows };
  });

  /** Replace the split. The parts must add up to the transaction exactly (the database enforces it too). */
  app.put<{ Params: { id: string } }>("/:id/splits", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const { parts } = SplitInput.parse(request.body);
    const tx = await ownTransaction(a.householdId, id, a.userId, true);
    if (tx.is_transfer) throw badRequest("A transfer cannot be split");
    const whole = BigInt(tx.amount_minor);
    let sum = 0n;
    for (const p of parts) {
      const v = safeBigInt(p.amountMinor);
      if (v === null) throw badRequest("Invalid amount");
      if (whole !== 0n && v > 0n !== whole > 0n)
        throw badRequest("Every part must have the same sign as the transaction");
      sum += v;
    }
    if (sum !== whole) throw badRequest(`The parts add up to ${sum} but the transaction is ${whole}`);
    const cats = parts.map((p) => p.categoryId).filter((c): c is string => !!c);
    if (cats.length > 0) {
      const { rows } = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM categories WHERE household_id = $1 AND id = ANY($2::uuid[])",
        [a.householdId, cats],
      );
      if (Number(rows[0]?.n) !== new Set(cats).size) throw badRequest("A category does not exist");
    }
    await withTransaction(pool, async (db) => {
      await db.query("DELETE FROM transaction_splits WHERE transaction_id = $1", [id]);
      await db.query(
        "UPDATE transactions SET is_split = true, user_modified = true, updated_at = now() WHERE id = $1",
        [id],
      );
      await db.query(
        `INSERT INTO transaction_splits (transaction_id, amount_minor, category_id, memo)
         SELECT $1, a, c, m FROM unnest($2::bigint[], $3::uuid[], $4::text[]) AS t(a, c, m)`,
        [id, parts.map((p) => p.amountMinor), parts.map((p) => p.categoryId), parts.map((p) => p.memo)],
      );
    });
    await audit(pool, request, "transaction.split", "transaction", id, { parts: parts.length });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id/splits", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    await ownTransaction(a.householdId, id, a.userId, true);
    await withTransaction(pool, async (db) => {
      await db.query("DELETE FROM transaction_splits WHERE transaction_id = $1", [id]);
      await db.query("UPDATE transactions SET is_split = false, updated_at = now() WHERE id = $1", [id]);
    });
    await audit(pool, request, "transaction.unsplit", "transaction", id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- attachments
  app.get<{ Params: { id: string } }>("/:id/attachments", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    await ownTransaction(a.householdId, id, a.userId);
    const { rows } = await pool.query(
      `SELECT id, filename, content_type AS "contentType", size_bytes AS "sizeBytes", created_at AS "createdAt"
         FROM transaction_attachments WHERE transaction_id = $1 ORDER BY created_at`,
      [id],
    );
    return { attachments: rows };
  });

  app.post<{ Params: { id: string } }>(
    "/:id/attachments",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      await ownTransaction(a.householdId, id, a.userId, true);
      let file: Buffer | null = null;
      let name = "attachment";
      let truncated = false;
      for await (const part of request.parts()) {
        if (part.type === "file") {
          file = await part.toBuffer();
          name = part.filename || name;
          truncated = part.file.truncated;
        }
      }
      if (!file) throw badRequest("Choose a file to attach");
      if (truncated || file.length > MAX_ATTACHMENT_BYTES)
        throw new HttpError(413, "too_large", "Attachments can be up to 10 MB");
      const mime = sniffMime(file);
      if (!mime || !ATTACHMENT_TYPES.has(mime)) throw badRequest("Attach a PDF, JPG, PNG, GIF or WEBP file");

      const attId = randomUUID();
      const key = `${a.householdId}/attachments/${attId}.bin`;
      await blobs.put(key, cipher.encryptBuffer(file, `attachment.${attId}`));
      try {
        // count and insert under one lock so two uploads cannot both slip under the cap
        await withTransaction(pool, async (db) => {
          await db.query("SELECT 1 FROM transactions WHERE id = $1 FOR UPDATE", [id]);
          const n = await db.query<{ n: number }>(
            "SELECT count(*)::int AS n FROM transaction_attachments WHERE transaction_id = $1",
            [id],
          );
          if ((n.rows[0]?.n ?? 0) >= MAX_ATTACHMENTS)
            throw badRequest(`A transaction can have up to ${MAX_ATTACHMENTS} attachments`);
          await db.query(
            `INSERT INTO transaction_attachments (id, household_id, transaction_id, filename, content_type, size_bytes, storage_key, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              attId,
              a.householdId,
              id,
              name.replace(/[^\w.\- ]+/g, "_").slice(0, 150) || "attachment",
              mime,
              file.length,
              key,
              a.userId,
            ],
          );
        });
      } catch (err) {
        await blobs.delete(key);
        throw err;
      }
      await audit(pool, request, "attachment.add", "transaction", id, { size: file.length, mime });
      return reply.status(201).send({ id: attId });
    },
  );

  app.get<{ Params: { id: string; attachmentId: string } }>(
    "/:id/attachments/:attachmentId",
    async (request, reply) => {
      const a = requireAuth(request);
      const id = Uuid.parse(request.params.id);
      const attId = Uuid.parse(request.params.attachmentId);
      const { rows } = await pool.query<{ filename: string; content_type: string; storage_key: string }>(
        `SELECT filename, content_type, storage_key FROM transaction_attachments
        WHERE id = $1 AND transaction_id = $2 AND household_id = $3
          AND ($4::uuid IS NULL OR (SELECT account_id FROM transactions x WHERE x.id = transaction_id) IS NULL OR (SELECT account_id FROM transactions x WHERE x.id = transaction_id) IN (SELECT visible_accounts($4::uuid)))`,
        [attId, id, a.householdId, a.userId],
      );
      const r = rows[0];
      if (!r) throw notFound("Attachment not found");
      const plain = cipher.decryptBuffer(await blobs.get(r.storage_key), `attachment.${attId}`);
      return reply
        .header("content-type", r.content_type)
        .header("content-disposition", `attachment; filename="${r.filename}"`)
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "private, no-store")
        .send(plain);
    },
  );

  app.delete<{ Params: { id: string; attachmentId: string } }>(
    "/:id/attachments/:attachmentId",
    async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const attId = Uuid.parse(request.params.attachmentId);
      const { rows } = await pool.query<{ storage_key: string }>(
        `DELETE FROM transaction_attachments
          WHERE id = $1 AND transaction_id = $2 AND household_id = $3
            AND acct_editable((SELECT account_id FROM transactions x WHERE x.id = transaction_id), $4)
        RETURNING storage_key`,
        [attId, id, a.householdId, a.userId],
      );
      const r = rows[0];
      if (!r) throw notFound("Attachment not found");
      await blobs.delete(r.storage_key);
      await audit(pool, request, "attachment.delete", "transaction", id);
      return { ok: true };
    },
  );
}
