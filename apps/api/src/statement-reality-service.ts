/**
 * The side of bank statements a tidy ledger does not have: a credit that is really a refund of something bought
 * earlier, the same row arriving twice from two formats, and a purchase pending until the statement shows it.
 * Every step here only suggests or flags; a person's yes is what changes a figure.
 */
import {
  chooseRefund,
  type HouseholdSettings,
  judgeDuplicate,
  matchPending,
  type PendingRow,
  type RefundCandidate,
} from "@financer/core";
import type pg from "pg";

type Db = Pick<pg.Pool, "query">;

interface CreditRow {
  id: string;
  account_id: string;
  posted_on: string;
  amount: string;
  text: string;
}

/**
 * Credits that may be refunds, reversals or cashback, each matched to the purchase it most likely undoes.
 * `txIds` limits the search to those credits (a transaction just added); otherwise recent credits are scanned.
 */
export async function suggestRefunds(
  db: Db,
  householdId: string,
  settings: Pick<HouseholdSettings, "refundLookbackDays">,
  opts: { txIds?: string[] } = {},
): Promise<number> {
  const look = settings.refundLookbackDays;
  const credits = await db.query<CreditRow>(
    `SELECT t.id, t.account_id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.amount_minor::text AS amount,
            trim(t.payee || ' ' || t.memo) AS text
       FROM transactions t
      WHERE t.household_id = $1 AND t.amount_minor > 0 AND NOT t.is_transfer AND NOT t.excluded AND NOT t.is_split
        AND ($2::uuid[] IS NULL OR t.id = ANY($2::uuid[]))
        AND t.posted_on >= current_date - $3::int
        AND NOT EXISTS (SELECT 1 FROM refund_links l WHERE l.refund_tx_id = t.id)`,
    [householdId, opts.txIds ?? null, look * 2],
  );
  if (credits.rows.length === 0) return 0;

  const accounts = [...new Set(credits.rows.map((c) => c.account_id))];
  const earliest = credits.rows.reduce((m, c) => (c.posted_on < m ? c.posted_on : m), "9999-12-31");
  const purchases = await db.query<{
    id: string;
    account_id: string;
    posted_on: string;
    amount: string;
    remaining: string;
    text: string;
  }>(
    `SELECT t.id, t.account_id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, (-t.amount_minor)::text AS amount,
            (-t.amount_minor - COALESCE((SELECT sum(l.amount_minor) FROM refund_links l
                                          WHERE l.original_tx_id = t.id AND l.state = 'confirmed'), 0))::text AS remaining,
            trim(t.payee || ' ' || t.memo) AS text
       FROM transactions t
      WHERE t.household_id = $1 AND t.account_id = ANY($2::uuid[]) AND t.amount_minor < 0
        AND NOT t.is_transfer AND NOT t.excluded AND NOT t.is_split AND t.kind <> 'one_time'
        AND t.posted_on >= $3::date - $4::int`,
    [householdId, accounts, earliest, look],
  );
  const byAccount = new Map<string, RefundCandidate[]>();
  for (const p of purchases.rows) {
    const list = byAccount.get(p.account_id) ?? [];
    list.push({
      id: p.id,
      text: p.text,
      date: p.posted_on,
      amountMinor: BigInt(p.amount),
      remainingMinor: BigInt(p.remaining),
    });
    byAccount.set(p.account_id, list);
  }

  let made = 0;
  for (const c of credits.rows) {
    const match = chooseRefund(
      { text: c.text, date: c.posted_on, amountMinor: BigInt(c.amount) },
      byAccount.get(c.account_id) ?? [],
      look,
    );
    if (!match) continue;
    const res = await db.query(
      `INSERT INTO refund_links (household_id, refund_tx_id, original_tx_id, amount_minor, reason)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (refund_tx_id, original_tx_id) DO NOTHING`,
      [householdId, c.id, match.id, match.amountMinor.toString(), match.reason],
    );
    made += res.rowCount ?? 0;
  }
  return made;
}

/** What is still free on a purchase and on a credit: the refundable room, and the part not yet matched. */
export async function refundRoom(
  db: Db,
  originalId: string,
  refundId: string,
  exceptLinkId: string | null,
): Promise<{ originalLeft: bigint; refundLeft: bigint }> {
  const r = await db.query<{ original_left: string | null; refund_left: string | null }>(
    `SELECT (SELECT -o.amount_minor - COALESCE((SELECT sum(l.amount_minor) FROM refund_links l
               WHERE l.original_tx_id = o.id AND l.state = 'confirmed' AND l.id IS DISTINCT FROM $3::uuid), 0)
               FROM transactions o WHERE o.id = $1)::text AS original_left,
            (SELECT f.amount_minor - COALESCE((SELECT sum(l.amount_minor) FROM refund_links l
               WHERE l.refund_tx_id = f.id AND l.state = 'confirmed' AND l.id IS DISTINCT FROM $3::uuid), 0)
               FROM transactions f WHERE f.id = $2)::text AS refund_left`,
    [originalId, refundId, exceptLinkId],
  );
  return {
    originalLeft: BigInt(r.rows[0]?.original_left ?? "0"),
    refundLeft: BigInt(r.rows[0]?.refund_left ?? "0"),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// import: pending purchases the statement has now posted, and rows that may already be held
// ---------------------------------------------------------------------------------------------------------------

export interface IncomingRow {
  key: string;
  date: string;
  amountMinor: bigint;
  text: string;
}

/**
 * Statement rows that are the posted version of a purchase entered earlier as pending. Returns the keys that
 * were absorbed into an existing transaction (promoted to posted), so the caller does not insert them again.
 */
export async function promotePending(
  db: Db,
  householdId: string,
  accountId: string,
  rows: IncomingRow[],
  batchId: string | null,
  windowDays: number,
): Promise<Set<string>> {
  const absorbed = new Set<string>();
  const pend = await db.query<{ id: string; date: string; amount: string; text: string }>(
    `SELECT id, to_char(posted_on,'YYYY-MM-DD') AS date, amount_minor::text AS amount, trim(payee || ' ' || memo) AS text
       FROM transactions WHERE household_id = $1 AND account_id = $2 AND state = 'pending'`,
    [householdId, accountId],
  );
  let free: PendingRow[] = pend.rows.map((p) => ({
    id: p.id,
    text: p.text,
    date: p.date,
    amountMinor: BigInt(p.amount),
  }));
  if (free.length === 0) return absorbed;
  for (const r of rows) {
    const hit = matchPending({ text: r.text, date: r.date, amountMinor: r.amountMinor }, free, windowDays);
    if (!hit) continue;
    const res = await db.query(
      `UPDATE transactions SET state = 'posted', posted_on = $2, external_key = $3, import_batch_id = COALESCE($4::uuid, import_batch_id),
              updated_at = now()
        WHERE id = $1 AND household_id = $5 AND state = 'pending'
          AND NOT EXISTS (SELECT 1 FROM transactions x WHERE x.account_id = transactions.account_id AND x.external_key = $3)`,
      [hit.id, r.date, r.key, batchId, householdId],
    );
    if ((res.rowCount ?? 0) > 0) {
      absorbed.add(r.key);
      free = free.filter((p) => p.id !== hit.id);
    }
  }
  return absorbed;
}

/**
 * New transactions from an import that may already be held under another key (a PDF after a CSV, a manual entry).
 * They stay in the books; each pair is listed for a person to keep or remove.
 */
export async function flagImportDuplicates(
  db: Db,
  householdId: string,
  batchId: string,
  newIds: string[],
  windowDays: number,
): Promise<number> {
  if (newIds.length === 0) return 0;
  const pairs = await db.query<{
    new_id: string;
    new_date: string;
    new_amount: string;
    new_text: string;
    old_id: string;
    old_date: string;
    old_text: string;
  }>(
    `SELECT n.id AS new_id, to_char(n.posted_on,'YYYY-MM-DD') AS new_date, n.amount_minor::text AS new_amount,
            trim(n.payee || ' ' || n.memo) AS new_text,
            e.id AS old_id, to_char(e.posted_on,'YYYY-MM-DD') AS old_date, trim(e.payee || ' ' || e.memo) AS old_text
       FROM transactions n
       JOIN transactions e ON e.account_id = n.account_id AND e.amount_minor = n.amount_minor AND e.id <> n.id
        AND abs(e.posted_on - n.posted_on) <= $3::int AND e.import_batch_id IS DISTINCT FROM n.import_batch_id
        AND e.household_id = n.household_id
      WHERE n.household_id = $1 AND n.id = ANY($2::uuid[])`,
    [householdId, newIds, windowDays],
  );
  let made = 0;
  for (const p of pairs.rows) {
    const v = judgeDuplicate(
      { text: p.new_text, date: p.new_date, amountMinor: BigInt(p.new_amount) },
      { text: p.old_text, date: p.old_date, amountMinor: BigInt(p.new_amount) },
      windowDays,
    );
    if (!v) continue;
    const res = await db.query(
      `INSERT INTO import_duplicates (household_id, batch_id, new_tx_id, existing_tx_id, reason, strong)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (new_tx_id, existing_tx_id) DO NOTHING`,
      [householdId, batchId, p.new_id, p.old_id, v.reason, v.strong],
    );
    made += res.rowCount ?? 0;
  }
  return made;
}
