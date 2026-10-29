/**
 * The details a bank prints on a statement, kept per account. Values are sealed with the install's field key; a keyed
 * fingerprint says whether a value is the same as the one we hold without opening it. The same value seen again only
 * moves `last_seen`; a changed value becomes the current one and the old one stays as history. Never duplicated.
 */
import { DETAIL_FIELDS, maskTail, SENSITIVE_DETAIL_FIELDS } from "@financer/core";
import type { Queryable } from "./db.js";
import type { FieldCipher } from "./security.js";

export const detailContext = (field: string) => `account_detail.${field}`;

const FIELD_SET = new Set<string>(DETAIL_FIELDS);

export interface RecordResult {
  added: number;
  changed: number;
  unchanged: number;
}

export async function recordAccountDetails(
  db: Queryable,
  cipher: FieldCipher,
  args: {
    householdId: string;
    accountId: string;
    fields: Partial<Record<string, string>>;
    /** the statement's last date, or today: when this value was seen */
    seenOn: string;
    source: string;
  },
): Promise<RecordResult> {
  const out: RecordResult = { added: 0, changed: 0, unchanged: 0 };
  for (const [field, value] of Object.entries(args.fields)) {
    if (!FIELD_SET.has(field) || typeof value !== "string" || value.trim() === "") continue;
    const ctx = detailContext(field);
    const hash = cipher.fingerprint(value, ctx);
    const cur = await db.query<{ id: string; value_hash: string; first_seen: string; last_seen: string }>(
      `SELECT id, value_hash, first_seen::text, last_seen::text FROM account_details
        WHERE account_id = $1 AND field = $2 AND is_current`,
      [args.accountId, field],
    );
    const row = cur.rows[0];
    if (row && row.value_hash === hash) {
      // an older statement must not pull last_seen backwards, nor a newer one leave first_seen too late
      await db.query(
        `UPDATE account_details SET last_seen = GREATEST(last_seen, $2::date), first_seen = LEAST(first_seen, $2::date) WHERE id = $1`,
        [row.id, args.seenOn],
      );
      out.unchanged++;
      continue;
    }
    // a value that was seen before and is now returning: only the newest sighting decides which is current
    if (row && args.seenOn < row.last_seen) {
      const past = await db.query<{ id: string }>(
        `SELECT id FROM account_details WHERE account_id = $1 AND field = $2 AND value_hash = $3 AND NOT is_current`,
        [args.accountId, field, hash],
      );
      if (past.rows[0]) {
        await db.query(
          `UPDATE account_details SET first_seen = LEAST(first_seen, $2::date), last_seen = GREATEST(last_seen, $2::date) WHERE id = $1`,
          [past.rows[0].id, args.seenOn],
        );
      } else {
        await db.query(
          `INSERT INTO account_details (household_id, account_id, field, value_enc, value_hash, is_current, first_seen, last_seen, source)
           VALUES ($1, $2, $3, $4, $5, false, $6, $6, $7)`,
          [args.householdId, args.accountId, field, cipher.encrypt(value, ctx), hash, args.seenOn, args.source],
        );
      }
      out.unchanged++;
      continue;
    }
    if (row) {
      await db.query(`UPDATE account_details SET is_current = false WHERE id = $1`, [row.id]);
      out.changed++;
    } else out.added++;
    await db.query(
      `INSERT INTO account_details (household_id, account_id, field, value_enc, value_hash, is_current, first_seen, last_seen, source)
       VALUES ($1, $2, $3, $4, $5, true, $6, $6, $7)`,
      [args.householdId, args.accountId, field, cipher.encrypt(value, ctx), hash, args.seenOn, args.source],
    );
  }
  return out;
}

export interface DetailView {
  field: string;
  value: string;
  masked: boolean;
  isCurrent: boolean;
  firstSeen: string;
  lastSeen: string;
}

/** The details of one account. Sensitive fields come back masked unless `reveal` is set (the caller audits that). */
export async function listAccountDetails(
  db: Queryable,
  cipher: FieldCipher,
  householdId: string,
  accountId: string,
  opts: { reveal: boolean; history: boolean },
): Promise<DetailView[]> {
  const { rows } = await db.query<{ field: string; value_enc: string; is_current: boolean; first_seen: string; last_seen: string }>(
    `SELECT field, value_enc, is_current, first_seen::text, last_seen::text FROM account_details
      WHERE household_id = $1 AND account_id = $2 ${opts.history ? "" : "AND is_current"}
      ORDER BY field, is_current DESC, last_seen DESC`,
    [householdId, accountId],
  );
  return rows.map((r) => {
    const plain = cipher.decrypt(r.value_enc, detailContext(r.field));
    const mask = !opts.reveal && SENSITIVE_DETAIL_FIELDS.has(r.field);
    return {
      field: r.field,
      value: mask ? maskTail(plain) : plain,
      masked: mask,
      isCurrent: r.is_current,
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
    };
  });
}
