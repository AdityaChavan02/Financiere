/**
 * Whole-household backup and restore.
 *
 * A backup is one file: every table that belongs to the household, plus (optionally) the documents and
 * receipts, compressed and sealed with AES-256-GCM under a key derived from a passphrase the owner
 * chooses. Identity fields are written in the clear *inside* that seal and re-encrypted with the
 * target install's own key on restore, so a backup does not depend on the old server's key.
 *
 * Restore keeps every id, which keeps links between records (and the bindings of encrypted files to
 * their records) intact, and is only allowed into an install that has no users yet.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb } from "node:crypto";
import { promisify } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import type pg from "pg";
import { badRequest, HttpError } from "./errors.js";
import type { FieldCipher } from "./security.js";
import type { BlobStore } from "./storage.js";

const scrypt = promisify(scryptCb) as (
  pw: string,
  salt: Buffer,
  len: number,
  opts: object,
) => Promise<Buffer>;

const MAGIC = Buffer.from("FNCRBK2\n", "utf8");
export const BACKUP_VERSION = 2;

interface TableSpec {
  name: string;
  /** SQL predicate with $1 = household id. */
  where: string;
}

const HH = "household_id = $1";
const BIZ = "business_id IN (SELECT id FROM businesses WHERE household_id = $1)";
const TX = "transaction_id IN (SELECT id FROM transactions WHERE household_id = $1)";
const USR = "user_id IN (SELECT id FROM users WHERE household_id = $1)";
const SEC = "security_id IN (SELECT id FROM securities WHERE household_id = $1)";

/** Every household table. The restore order is derived from foreign keys, not from this order. */
export const TABLES: TableSpec[] = [
  { name: "households", where: "id = $1" },
  { name: "users", where: HH },
  { name: "mfa_recovery_codes", where: USR },
  { name: "webauthn_credentials", where: USR },
  { name: "sso_identities", where: USR },
  { name: "people", where: HH },
  { name: "accounts", where: HH },
  { name: "account_shares", where: "account_id IN (SELECT id FROM accounts WHERE household_id = $1)" },
  { name: "account_valuations", where: HH },
  { name: "account_details", where: HH },
  { name: "feedback_messages", where: HH },
  { name: "household_intent_examples", where: HH },
  { name: "transaction_trash", where: HH },
  { name: "categories", where: HH },
  { name: "merchants", where: HH },
  { name: "tags", where: HH },
  { name: "import_batches", where: HH },
  { name: "transactions", where: HH },
  { name: "transaction_tags", where: TX },
  { name: "transaction_splits", where: TX },
  { name: "transaction_attachments", where: HH },
  { name: "transfers", where: HH },
  { name: "rejected_transfers", where: HH },
  { name: "rules", where: HH },
  { name: "rule_runs", where: HH },
  { name: "budgets", where: HH },
  { name: "budget_rollover", where: HH },
  { name: "budget_months", where: HH },
  { name: "goals", where: HH },
  { name: "goal_accounts", where: "goal_id IN (SELECT id FROM goals WHERE household_id = $1)" },
  { name: "goal_pledges", where: HH },
  { name: "goal_pots", where: HH },
  { name: "goal_pot_entries", where: "pot_id IN (SELECT id FROM goal_pots WHERE household_id = $1)" },
  { name: "recurring_series", where: HH },
  { name: "recurring_occurrences", where: HH },
  { name: "recurring_allocations", where: HH },
  {
    name: "recurring_rejections",
    where: "series_id IN (SELECT id FROM recurring_series WHERE household_id = $1)",
  },
  { name: "recurring_price_changes", where: HH },
  { name: "securities", where: HH },
  { name: "security_prices", where: SEC },
  { name: "security_splits", where: SEC },
  { name: "trades", where: HH },
  { name: "exchange_rates", where: HH },
  { name: "businesses", where: HH },
  { name: "ledger_accounts", where: BIZ },
  { name: "parties", where: BIZ },
  { name: "business_counters", where: BIZ },
  { name: "journal_entries", where: BIZ },
  { name: "journal_lines", where: BIZ },
  { name: "invoices", where: BIZ },
  {
    name: "invoice_lines",
    where:
      "invoice_id IN (SELECT id FROM invoices WHERE business_id IN (SELECT id FROM businesses WHERE household_id = $1))",
  },
  { name: "payments", where: BIZ },
  { name: "properties", where: HH },
  { name: "property_costs", where: "property_id IN (SELECT id FROM properties WHERE household_id = $1)" },
  { name: "holdings", where: HH },
  { name: "holding_rates", where: HH },
  { name: "policies", where: HH },
  { name: "sinking_funds", where: HH },
  {
    name: "sinking_contributions",
    where: "fund_id IN (SELECT id FROM sinking_funds WHERE household_id = $1)",
  },
  { name: "pending_items", where: HH },
  { name: "pending_settlements", where: "item_id IN (SELECT id FROM pending_items WHERE household_id = $1)" },
  { name: "reminders", where: HH },
  { name: "boards", where: HH },
  { name: "household_settings", where: HH },
  { name: "plan_templates", where: HH },
  { name: "property_values", where: HH },
  { name: "refund_links", where: HH },
  { name: "import_duplicates", where: HH },
  { name: "user_preferences", where: USR },
  { name: "notification_state", where: USR },
  { name: "documents", where: HH },
];

const PERSON_SEALED = [
  ["pan_enc", "person.pan"],
  ["aadhaar_last4_enc", "person.aadhaar_last4"],
  ["passport_no_enc", "person.passport_no"],
  ["licence_no_enc", "person.licence_no"],
  ["phone_enc", "person.phone"],
  ["address_enc", "person.address"],
  ["other_ids_enc", "person.other_ids"],
] as const;

export interface BackupFile {
  kind: "document" | "attachment";
  id: string;
  /** Path of the blob in the store (kept so restore can write it back where the row points). */
  key: string;
  mime: string;
  dataBase64: string;
}

export interface BackupPayload {
  version: number;
  exportedAt: string;
  counts: Record<string, number>;
  tables: Record<string, Record<string, unknown>[]>;
  files: BackupFile[];
  /** Files the backup could not include (missing or unreadable), by name, so a silent gap is never a surprise. */
  skipped: string[];
  note: string;
}

// ------------------------------------------------------------------ sealing
async function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return scrypt(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}

export async function sealBackup(payload: BackupPayload, passphrase: string): Promise<Buffer> {
  const salt = randomBytes(16);
  const key = await deriveKey(passphrase, salt);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(MAGIC);
  const body = Buffer.concat([
    cipher.update(gzipSync(Buffer.from(JSON.stringify(payload), "utf8"))),
    cipher.final(),
  ]);
  return Buffer.concat([MAGIC, salt, nonce, cipher.getAuthTag(), body]);
}

export async function openBackup(file: Buffer, passphrase: string): Promise<BackupPayload> {
  if (file.length < MAGIC.length + 16 + 12 + 16 || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw badRequest("That is not a backup file from this app");
  }
  let o = MAGIC.length;
  const salt = file.subarray(o, o + 16);
  o += 16;
  const nonce = file.subarray(o, o + 12);
  o += 12;
  const tag = file.subarray(o, o + 16);
  o += 16;
  const key = await deriveKey(passphrase, salt);
  const d = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  d.setAAD(MAGIC);
  d.setAuthTag(tag);
  try {
    const plain = gunzipSync(Buffer.concat([d.update(file.subarray(o)), d.final()]));
    return JSON.parse(plain.toString("utf8")) as BackupPayload;
  } catch {
    throw new HttpError(400, "bad_passphrase", "The passphrase is wrong, or the file is damaged");
  }
}

// ------------------------------------------------------------------ export
export async function buildBackup(
  db: Pick<pg.Pool, "query">,
  householdId: string,
  deps: { cipher: FieldCipher; blobs: BlobStore; includeFiles: boolean; maxFileBytes: number },
): Promise<BackupPayload> {
  const tables: BackupPayload["tables"] = {};
  const counts: Record<string, number> = {};
  for (const t of TABLES) {
    const { rows } = await db.query<{ j: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS j FROM ${t.name} t WHERE ${t.where}`,
      [householdId],
    );
    tables[t.name] = rows.map((r) => r.j);
    counts[t.name] = rows.length;
  }

  // identity fields leave the server's key: stored in clear inside the sealed backup
  for (const p of tables.people ?? []) {
    for (const [col, ctx] of PERSON_SEALED) {
      const v = p[col];
      if (typeof v === "string" && v) p[col] = deps.cipher.decrypt(v, ctx);
    }
  }
  // bank-printed account details leave the server key the same way (the keyed fingerprint is recomputed on restore)
  for (const d of tables.account_details ?? []) {
    if (typeof d.value_enc === "string" && d.value_enc)
      d.value_enc = deps.cipher.decrypt(d.value_enc, `account_detail.${String(d.field)}`);
    delete d.value_hash;
  }
  // an attached screenshot leaves the server key the same way (a bytea travels as \x plus hex)
  for (const m of tables.feedback_messages ?? []) {
    if (typeof m.screenshot_enc === "string" && m.screenshot_enc.startsWith("\\x"))
      m.screenshot_enc = `\\x${deps.cipher.decryptBuffer(Buffer.from(m.screenshot_enc.slice(2), "hex"), `feedback.${String(m.id)}`).toString("hex")}`;
  }
  // the authenticator secret leaves the server key the same way
  for (const u of tables.users ?? []) {
    if (typeof u.totp_secret === "string" && u.totp_secret)
      u.totp_secret = deps.cipher.decrypt(u.totp_secret, "user.totp");
  }
  // sessions, API keys, invitations and reset links are never exported; password hashes stay (so the
  // same logins work after restore)

  const files: BackupFile[] = [];
  const skipped: string[] = [];
  let total = 0;
  if (deps.includeFiles) {
    for (const d of tables.documents ?? []) {
      const key = `${householdId}/${String(d.storage_key)}`;
      const id = String(d.id);
      try {
        const sealed = await deps.blobs.get(key);
        const plain = deps.cipher.decryptBuffer(sealed, `document.${id}`);
        total += plain.length;
        if (total > deps.maxFileBytes)
          throw badRequest(
            "The files are too large for one backup. Leave the files out and back them up separately.",
          );
        files.push({ kind: "document", id, key, mime: String(d.mime), dataBase64: plain.toString("base64") });
      } catch (err) {
        if (err instanceof HttpError) throw err; // a missing file should not sink the whole backup
        skipped.push(`document "${String(d.title)}"`);
      }
    }
    for (const a of tables.transaction_attachments ?? []) {
      const id = String(a.id);
      const key = String(a.storage_key);
      try {
        const plain = deps.cipher.decryptBuffer(await deps.blobs.get(key), `attachment.${id}`);
        total += plain.length;
        if (total > deps.maxFileBytes)
          throw badRequest(
            "The files are too large for one backup. Leave the files out and back them up separately.",
          );
        files.push({
          kind: "attachment",
          id,
          key,
          mime: String(a.content_type),
          dataBase64: plain.toString("base64"),
        });
      } catch (err) {
        if (err instanceof HttpError) throw err;
        skipped.push(`attachment "${String(a.filename)}"`);
      }
    }
  }
  return {
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    counts,
    tables,
    files,
    skipped,
    note: "Sealed with the owner's passphrase. Restore into a fresh install of the same app.",
  };
}

// ------------------------------------------------------------------ restore
/** Tables in an order where every parent precedes its children, from the live foreign keys. */
async function restoreOrder(db: Pick<pg.Pool, "query">): Promise<string[]> {
  const names = TABLES.map((t) => t.name);
  const { rows } = await db.query<{ child: string; parent: string }>(
    `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent
       FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
  );
  const deps = new Map<string, Set<string>>(names.map((n) => [n, new Set()]));
  for (const r of rows) {
    if (r.child !== r.parent && deps.has(r.child) && deps.has(r.parent)) deps.get(r.child)?.add(r.parent);
  }
  const out: string[] = [];
  const done = new Set<string>();
  const visit = (n: string, stack: Set<string>) => {
    if (done.has(n) || stack.has(n)) return;
    stack.add(n);
    for (const p of deps.get(n) ?? []) visit(p, stack);
    stack.delete(n);
    done.add(n);
    out.push(n);
  };
  for (const n of names) visit(n, new Set());
  return out;
}

/**
 * Every link in a backup must stay inside the backup. Each foreign key of a restored row has to name a row of the
 * same backup (or be empty), and there is exactly one household. Without this, a crafted backup restored into an
 * install that already has people could point at someone else's account, user or sign-in, because restore keeps ids.
 */
async function assertSelfContained(
  db: Pick<pg.Pool, "query">,
  tables: Record<string, Record<string, unknown>[]>,
): Promise<void> {
  if ((tables.households ?? []).length !== 1) throw badRequest("A backup must hold exactly one household");
  const { rows: fks } = await db.query<{ child: string; parent: string; cols: string[]; refs: string[] }>(
    `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
            ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.i) AS cols,
            ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.i) AS refs
       FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
  );
  const key = (row: Record<string, unknown>, cols: string[]) =>
    cols.map((c) => String(row[c])).join("\u0000");
  const present = new Map<string, Set<string>>();
  for (const fk of fks) {
    const rows = tables[fk.child] ?? [];
    if (rows.length === 0) continue;
    const id = `${fk.parent}(${fk.refs.join(",")})`;
    let have = present.get(id);
    if (!have) {
      have = new Set((tables[fk.parent] ?? []).map((r) => key(r, fk.refs)));
      present.set(id, have);
    }
    for (const row of rows) {
      // as in SQL (MATCH SIMPLE): a link with any empty part is no link
      if (fk.cols.some((c) => row[c] === null || row[c] === undefined)) continue;
      if (!have.has(key(row, fk.cols)))
        throw badRequest(
          `The backup links ${fk.child}.${fk.cols.join(",")} to a record that is not in the backup, so it cannot be restored`,
        );
    }
  }
}

export interface RestoreResult {
  tables: Record<string, number>;
  files: number;
  users: number;
}

export async function restoreBackup(
  client: pg.PoolClient,
  payload: BackupPayload,
  deps: { cipher: FieldCipher; blobs: BlobStore; householdId?: string; allowIntoExisting?: boolean },
): Promise<RestoreResult> {
  if (payload.version !== BACKUP_VERSION)
    throw badRequest(`This backup is version ${payload.version}; this app reads version ${BACKUP_VERSION}`);
  const known = new Set(TABLES.map((t) => t.name));
  for (const name of Object.keys(payload.tables)) {
    if (!known.has(name)) throw badRequest(`The backup holds data this version does not know: ${name}`);
  }
  const hh = payload.tables.households?.[0];
  if (!hh) throw badRequest("The backup has no household in it");
  await assertSelfContained(client, payload.tables);

  const exists = await client.query("SELECT 1 FROM users LIMIT 1");
  if (exists.rowCount) {
    // an install that lets anyone sign up can take a household back in, as long as nothing in it clashes
    if (!deps.allowIntoExisting)
      throw badRequest("This install already has people in it. Restore into a fresh install.");
    const emails = (payload.tables.users ?? []).map((u) => String(u.email ?? "").toLowerCase());
    const clash = await client.query(
      "SELECT 1 FROM households WHERE id = $1 UNION ALL SELECT 1 FROM users WHERE lower(email) = ANY($2::text[])",
      [hh.id, emails],
    );
    if (clash.rowCount)
      throw badRequest("This household, or one of its people, already has an account here.");
  }

  // identity fields back under this install's key
  for (const p of payload.tables.people ?? []) {
    for (const [col, ctx] of PERSON_SEALED) {
      const v = p[col];
      if (typeof v === "string" && v) p[col] = deps.cipher.encrypt(v, ctx);
    }
  }

  for (const d of payload.tables.account_details ?? []) {
    const plain = typeof d.value_enc === "string" ? d.value_enc : "";
    const ctx = `account_detail.${String(d.field)}`;
    d.value_enc = deps.cipher.encrypt(plain, ctx);
    d.value_hash = deps.cipher.fingerprint(plain, ctx);
  }

  for (const m of payload.tables.feedback_messages ?? []) {
    if (typeof m.screenshot_enc === "string" && m.screenshot_enc.startsWith("\\x"))
      m.screenshot_enc = `\\x${deps.cipher.encryptBuffer(Buffer.from(m.screenshot_enc.slice(2), "hex"), `feedback.${String(m.id)}`).toString("hex")}`;
  }

  for (const u of payload.tables.users ?? []) {
    if (typeof u.totp_secret === "string" && u.totp_secret)
      u.totp_secret = deps.cipher.encrypt(u.totp_secret, "user.totp");
  }

  const order = await restoreOrder(client);
  const loaded: Record<string, number> = {};
  // a closed period would refuse the old entries; reopen while loading, close again after
  const bizLocks = new Map<string, string>();
  for (const b of payload.tables.businesses ?? []) {
    if (b.lock_through) {
      bizLocks.set(String(b.id), String(b.lock_through));
      b.lock_through = null;
    }
  }

  for (const name of order) {
    const rows = payload.tables[name] ?? [];
    if (rows.length === 0) continue;
    const cols = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER'
        ORDER BY ordinal_position`,
      [name],
    );
    const list = cols.rows.map((c) => `"${c.column_name}"`).join(", ");
    // in chunks so a large ledger does not become one enormous parameter
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000);
      await client.query(
        `INSERT INTO ${name} (${list}) SELECT ${list} FROM jsonb_populate_recordset(NULL::${name}, $1::jsonb)`,
        [JSON.stringify(chunk)],
      );
    }
    loaded[name] = rows.length;
  }

  for (const [id, lock] of bizLocks) {
    await client.query("UPDATE businesses SET lock_through = $2 WHERE id = $1", [id, lock]);
  }

  // files go back sealed under this install's key, bound to the same record ids
  let fileCount = 0;
  const hhId = String(hh.id);
  for (const f of payload.files ?? []) {
    const plain = Buffer.from(f.dataBase64, "base64");
    const context = f.kind === "document" ? `document.${f.id}` : `attachment.${f.id}`;
    await deps.blobs.put(
      f.key.startsWith(hhId) ? f.key : `${hhId}/${f.key}`,
      deps.cipher.encryptBuffer(plain, context),
    );
    fileCount++;
  }
  return { tables: loaded, files: fileCount, users: loaded.users ?? 0 };
}
