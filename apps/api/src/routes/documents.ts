/**
 * Documents: upload, list, download, edit, delete.
 *  - The file type is decided from the file's own bytes (magic numbers), never from the name or the
 *    client's claimed type, and only a short allowlist is accepted.
 *  - Files are encrypted at rest (AES-256-GCM, bound to the document id) and stored under a generated
 *    name; a user-supplied name never touches the file system.
 *  - Access follows the same rule as identity details (people-access.ts); an identity document that is
 *    not attached to anyone is admin-only.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { IsoDateString, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, forbidden, HttpError, notFound } from "../errors.js";
import { canSeeDetails, type PersonLinks, viewerPersonId, visiblePersonIds } from "../people-access.js";

const DOC_TYPES = [
  "identity",
  "statement",
  "invoice",
  "insurance",
  "tax",
  "agreement",
  "medical",
  "education",
  "other",
] as const;

/** Decide the type from the bytes. Returns null for anything not on the allowlist. */
export function sniffMime(b: Buffer): string | null {
  if (b.length >= 5 && b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString("latin1") === "RIFF" &&
    b.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  if (
    b.length >= 12 &&
    b.subarray(4, 8).toString("latin1") === "ftyp" &&
    /heic|heix|mif1|msf1/.test(b.subarray(8, 12).toString("latin1"))
  )
    return "image/heic";
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    // OOXML containers (xlsx/docx). A plain zip is refused: we only want office documents.
    const head = b.subarray(0, Math.min(b.length, 4096)).toString("latin1");
    if (head.includes("[Content_Types].xml") || head.includes("word/") || head.includes("xl/")) {
      return head.includes("xl/")
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }
  }
  return null;
}

interface DocRow {
  id: string;
  household_id: string;
  person_id: string | null;
  property_id: string | null;
  account_id: string | null;
  title: string;
  doc_type: string;
  mime: string;
  size_bytes: string;
  expiry_on: string | null;
  created_at: string;
  storage_key: string;
}

const DOC_COLUMNS = `d.id, d.household_id, d.person_id, d.property_id, d.account_id, d.title, d.doc_type, d.mime, d.size_bytes::text,
  to_char(d.expiry_on,'YYYY-MM-DD') AS expiry_on, d.created_at::text, d.storage_key`;

export async function documentRoutes(app: FastifyInstance): Promise<void> {
  const { pool, cipher, config } = app;

  const present = (r: DocRow) => ({
    id: r.id,
    personId: r.person_id,
    propertyId: r.property_id,
    accountId: r.account_id,
    title: r.title,
    docType: r.doc_type,
    mime: r.mime,
    sizeBytes: Number(r.size_bytes),
    expiryOn: r.expiry_on,
    createdAt: r.created_at,
  });

  /** May this viewer open/change this document? */
  async function allowed(request: Parameters<typeof requireAuth>[0], doc: DocRow): Promise<boolean> {
    const a = requireAuth(request);
    if (a.role === "owner" || a.role === "admin") return true;
    if (doc.person_id === null) return doc.doc_type !== "identity";
    const { rows } = await pool.query<PersonLinks>(
      "SELECT id, user_id, father_id, mother_id FROM people WHERE id = $1 AND household_id = $2",
      [doc.person_id, a.householdId],
    );
    const p = rows[0];
    return p ? canSeeDetails(a, p, await viewerPersonId(pool, a)) : false;
  }

  async function load(request: Parameters<typeof requireAuth>[0], id: string): Promise<DocRow> {
    const a = requireAuth(request);
    const { rows } = await pool.query<DocRow>(
      `SELECT ${DOC_COLUMNS} FROM documents d
        WHERE d.id = $1 AND d.household_id = $2 AND ($3::uuid IS NULL OR d.account_id IS NULL OR d.account_id IN (SELECT visible_accounts($3::uuid)))`,
      [id, a.householdId, a.userId],
    );
    const doc = rows[0];
    // not found and not allowed look the same, so ids cannot be probed
    if (!doc || !(await allowed(request, doc))) throw notFound("Document not found");
    return doc;
  }

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const q = z
      .object({ personId: Uuid.optional(), propertyId: Uuid.optional(), accountId: Uuid.optional() })
      .parse(request.query);
    const visible = await visiblePersonIds(pool, a);
    const params: unknown[] = [a.householdId];
    const where = ["d.household_id = $1"];
    if (q.personId) {
      params.push(q.personId);
      where.push(`d.person_id = $${params.length}`);
    }
    if (q.propertyId) {
      params.push(q.propertyId);
      where.push(`d.property_id = $${params.length}`);
    }
    if (q.accountId) {
      params.push(q.accountId);
      where.push(`d.account_id = $${params.length}`);
    }
    params.push(a.userId);
    where.push(
      `($${params.length}::uuid IS NULL OR d.account_id IS NULL OR d.account_id IN (SELECT visible_accounts($${params.length}::uuid)))`,
    );
    if (visible !== "all") {
      params.push(visible);
      where.push(
        `((d.person_id IS NULL AND d.doc_type <> 'identity') OR d.person_id = ANY($${params.length}::uuid[]))`,
      );
    }
    const { rows } = await pool.query<DocRow>(
      `SELECT ${DOC_COLUMNS} FROM documents d WHERE ${where.join(" AND ")} ORDER BY d.created_at DESC LIMIT 500`,
      params,
    );
    return { documents: rows.map(present) };
  });

  app.post("/", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const a = requireWriter(request);
    const fields: Record<string, string> = {};
    let file: Buffer | null = null;
    let truncated = false;
    for await (const part of request.parts()) {
      if (part.type === "file") {
        file = await part.toBuffer();
        truncated = part.file.truncated;
      } else {
        fields[part.fieldname] = String(part.value).slice(0, 500);
      }
    }
    if (!file) throw badRequest("Choose a file to upload");
    if (truncated) throw new HttpError(413, "too_large", `File is larger than ${config.MAX_UPLOAD_MB} MB`);
    const meta = z
      .object({
        title: z.string().trim().min(1).max(200),
        docType: z.enum(DOC_TYPES).default("other"),
        personId: Uuid.optional(),
        propertyId: Uuid.optional(),
        accountId: Uuid.optional(),
        expiryOn: IsoDateString.optional(),
      })
      .parse({
        ...fields,
        personId: fields.personId || undefined,
        propertyId: fields.propertyId || undefined,
        accountId: fields.accountId || undefined,
        expiryOn: fields.expiryOn || undefined,
      });

    const mime = sniffMime(file);
    if (!mime) throw badRequest("Only PDF, JPG, PNG, WEBP, HEIC, Word and Excel files can be stored");

    if (meta.personId) {
      const { rows } = await pool.query<PersonLinks>(
        "SELECT id, user_id, father_id, mother_id FROM people WHERE id = $1 AND household_id = $2",
        [meta.personId, a.householdId],
      );
      const p = rows[0];
      if (!p) throw badRequest("That person does not exist");
      if (!canSeeDetails(a, p, await viewerPersonId(pool, a)))
        throw forbidden("You cannot add documents to that person");
    } else if (meta.docType === "identity" && a.role !== "owner" && a.role !== "admin") {
      throw forbidden("Identity documents must be attached to a person");
    }

    if (meta.propertyId) {
      const ok = await pool.query("SELECT 1 FROM properties WHERE id = $1 AND household_id = $2", [
        meta.propertyId,
        a.householdId,
      ]);
      if (!ok.rowCount) throw badRequest("That property does not exist");
    }
    if (meta.accountId) {
      const ok = await pool.query(
        "SELECT 1 FROM accounts WHERE id = $1 AND household_id = $2 AND ($3::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($3::uuid)))",
        [meta.accountId, a.householdId, a.userId],
      );
      if (!ok.rowCount) throw badRequest("That account does not exist");
    }

    const id = randomUUID();
    const sha = createHash("sha256").update(file).digest("hex");
    const dir = join(config.STORAGE_DIR, a.householdId);
    await mkdir(dir, { recursive: true });
    const storageKey = `${id}.bin`;
    await writeFile(join(dir, storageKey), cipher.encryptBuffer(file, `document.${id}`), { mode: 0o600 });
    try {
      await pool.query(
        `INSERT INTO documents (id, household_id, person_id, title, doc_type, mime, size_bytes, sha256, storage_key, expiry_on, uploaded_by, property_id, account_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          a.householdId,
          meta.personId ?? null,
          meta.title,
          meta.docType,
          mime,
          file.length,
          sha,
          storageKey,
          meta.expiryOn ?? null,
          a.userId,
          meta.propertyId ?? null,
          meta.accountId ?? null,
        ],
      );
    } catch (err) {
      await rm(join(dir, storageKey), { force: true });
      throw err;
    }
    await audit(pool, request, "document.upload", "document", id, { size: file.length, mime });
    return reply.status(201).send({ id });
  });

  app.get<{ Params: { id: string } }>("/:id/download", async (request, reply) => {
    const doc = await load(request, Uuid.parse(request.params.id));
    const a = requireAuth(request);
    const raw = await readFile(join(config.STORAGE_DIR, a.householdId, doc.storage_key));
    const plain = cipher.decryptBuffer(raw, `document.${doc.id}`);
    await audit(pool, request, "document.download", "document", doc.id);
    const safeName = doc.title.replace(/[^\w.\- ]+/g, "_").slice(0, 100) || "document";
    return reply
      .header("content-type", doc.mime)
      .header("content-disposition", `attachment; filename="${safeName}"`)
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, no-store")
      .send(plain);
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const doc = await load(request, Uuid.parse(request.params.id));
    const body = z
      .object({
        title: z.string().trim().min(1).max(200).optional(),
        docType: z.enum(DOC_TYPES).optional(),
        expiryOn: IsoDateString.nullable().optional(),
      })
      .parse(request.body);
    const sets: string[] = [];
    const params: unknown[] = [];
    if (body.title !== undefined) {
      params.push(body.title);
      sets.push(`title = $${params.length}`);
    }
    if (body.docType !== undefined) {
      params.push(body.docType);
      sets.push(`doc_type = $${params.length}`);
    }
    if (body.expiryOn !== undefined) {
      params.push(body.expiryOn);
      sets.push(`expiry_on = $${params.length}`);
    }
    if (sets.length === 0) return { ok: true };
    params.push(doc.id, a.householdId);
    await pool.query(
      `UPDATE documents SET ${sets.join(", ")} WHERE id = $${params.length - 1} AND household_id = $${params.length}`,
      params,
    );
    await audit(pool, request, "document.update", "document", doc.id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const doc = await load(request, Uuid.parse(request.params.id));
    // the row is kept for 30 days (the file stays where it is) so a delete can be undone
    const expired = await pool.query<{ storage_key: string }>(
      "DELETE FROM document_trash WHERE household_id = $1 AND deleted_at < now() - interval '30 days' RETURNING storage_key",
      [a.householdId],
    );
    for (const e of expired.rows) await rm(join(config.STORAGE_DIR, a.householdId, e.storage_key), { force: true });
    const undoId = await withTransaction(pool, async (db) => {
      const row = await db.query<{ payload: unknown }>(
        "DELETE FROM documents WHERE id = $1 AND household_id = $2 RETURNING to_jsonb(documents) AS payload",
        [doc.id, a.householdId],
      );
      if (!row.rows[0]) return null;
      const t = await db.query<{ id: string }>(
        "INSERT INTO document_trash (household_id, user_id, storage_key, payload) VALUES ($1,$2,$3,$4::jsonb) RETURNING id",
        [a.householdId, a.userId, doc.storage_key, JSON.stringify(row.rows[0].payload)],
      );
      return t.rows[0]?.id ?? null;
    });
    await audit(pool, request, "document.delete", "document", doc.id);
    return { ok: true, undoId };
  });

  /** Put a deleted document back, exactly as it was, within 30 days. */
  app.post("/undo-delete", async (request) => {
    const a = requireWriter(request);
    const { undoId } = z.object({ undoId: Uuid }).parse(request.body);
    const restored = await withTransaction(pool, async (db) => {
      const t = await db.query<{ payload: Record<string, unknown>; storage_key: string }>(
        "SELECT payload, storage_key FROM document_trash WHERE id = $1 AND household_id = $2 AND deleted_at > now() - interval '30 days' FOR UPDATE",
        [undoId, a.householdId],
      );
      const row = t.rows[0];
      if (!row) return null;
      // a person or property removed since then no longer exists: the document comes back without that link
      const p = row.payload;
      const gone = async (table: string, key: string) => {
        const id = p[key];
        if (typeof id !== "string") return;
        const found = await db.query(`SELECT 1 FROM ${table} WHERE id = $1 AND household_id = $2`, [id, a.householdId]);
        if (!found.rowCount) p[key] = null;
      };
      await gone("people", "person_id");
      await gone("properties", "property_id");
      await gone("accounts", "account_id");
      await db.query("INSERT INTO documents SELECT * FROM jsonb_populate_record(NULL::documents, $1::jsonb)", [JSON.stringify(p)]);
      await db.query("DELETE FROM document_trash WHERE id = $1", [undoId]);
      return p.id as string;
    });
    if (!restored) throw notFound("That document can no longer be put back");
    await audit(pool, request, "document.undo_delete", "document", restored);
    return { ok: true, id: restored };
  });
}
