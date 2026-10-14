/**
 * The posting engine for a business's books. Everything that touches the ledger goes through
 * `postEntry`, inside the caller's database transaction. Balancing, immutability and period locks are
 * enforced by the database itself (migration 005); this module adds numbering and friendly errors.
 */
import type pg from "pg";
import { badRequest } from "../errors.js";

export interface PostLine {
  accountId: string;
  debitMinor?: bigint;
  creditMinor?: bigint;
  partyId?: string | null;
  memo?: string;
}

export interface PostEntryInput {
  businessId: string;
  date: string;
  memo: string;
  sourceType: "manual" | "invoice" | "payment" | "reversal" | "opening";
  sourceId?: string | null;
  reversesId?: string | null;
  userId: string | null;
  lines: PostLine[];
}

/** Next value of a per-business counter, taken under a row lock so numbers are gapless and never repeat. */
export async function nextCounter(
  db: pg.PoolClient,
  businessId: string,
  counter: "entry" | "sale" | "purchase",
): Promise<number> {
  await db.query(
    "INSERT INTO business_counters (business_id, counter, next_value) VALUES ($1, $2, 1) ON CONFLICT DO NOTHING",
    [businessId, counter],
  );
  const { rows } = await db.query<{ v: string }>(
    "UPDATE business_counters SET next_value = next_value + 1 WHERE business_id = $1 AND counter = $2 RETURNING (next_value - 1)::text AS v",
    [businessId, counter],
  );
  return Number(rows[0]?.v);
}

export async function postEntry(db: pg.PoolClient, input: PostEntryInput): Promise<string> {
  const lines = input.lines.filter((l) => (l.debitMinor ?? 0n) > 0n || (l.creditMinor ?? 0n) > 0n);
  if (lines.length < 2) throw badRequest("An entry needs at least two lines with an amount");
  let d = 0n;
  let c = 0n;
  for (const l of lines) {
    if ((l.debitMinor ?? 0n) > 0n && (l.creditMinor ?? 0n) > 0n)
      throw badRequest("A line is either a debit or a credit, not both");
    d += l.debitMinor ?? 0n;
    c += l.creditMinor ?? 0n;
  }
  if (d !== c) throw badRequest(`Debits (${d}) and credits (${c}) must be equal`);

  const no = await nextCounter(db, input.businessId, "entry");
  const entry = await db.query<{ id: string }>(
    `INSERT INTO journal_entries (business_id, entry_no, entry_date, memo, source_type, source_id, reverses_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      input.businessId,
      no,
      input.date,
      input.memo,
      input.sourceType,
      input.sourceId ?? null,
      input.reversesId ?? null,
      input.userId,
    ],
  );
  const id = entry.rows[0]?.id as string;
  await db.query(
    `INSERT INTO journal_lines (entry_id, business_id, account_id, entry_date, debit_minor, credit_minor, party_id, memo)
     SELECT $1, $2, a, $3::date, d, c, p, m
       FROM unnest($4::uuid[], $5::bigint[], $6::bigint[], $7::uuid[], $8::text[]) AS t(a, d, c, p, m)`,
    [
      id,
      input.businessId,
      input.date,
      lines.map((l) => l.accountId),
      lines.map((l) => (l.debitMinor ?? 0n).toString()),
      lines.map((l) => (l.creditMinor ?? 0n).toString()),
      lines.map((l) => l.partyId ?? null),
      lines.map((l) => (l.memo ?? "").slice(0, 200)),
    ],
  );
  return id;
}

/** Post an exact mirror image of an entry (debits and credits swapped), dated `date`. */
export async function reverseEntry(
  db: pg.PoolClient,
  businessId: string,
  entryId: string,
  date: string,
  userId: string | null,
  memo: string,
): Promise<string> {
  const lines = await db.query<{
    account_id: string;
    debit_minor: string;
    credit_minor: string;
    party_id: string | null;
  }>(
    "SELECT account_id, debit_minor::text, credit_minor::text, party_id FROM journal_lines WHERE entry_id = $1 AND business_id = $2",
    [entryId, businessId],
  );
  if (lines.rows.length === 0) throw badRequest("That entry does not exist");
  return postEntry(db, {
    businessId,
    date,
    memo,
    sourceType: "reversal",
    reversesId: entryId,
    userId,
    lines: lines.rows.map((l) => ({
      accountId: l.account_id,
      debitMinor: BigInt(l.credit_minor),
      creditMinor: BigInt(l.debit_minor),
      partyId: l.party_id,
    })),
  });
}

/** Starter chart of accounts for an Indian small business. */
export const DEFAULT_CHART: { code: string; name: string; type: string; key?: string }[] = [
  { code: "1000", name: "Cash in hand", type: "asset", key: "cash" },
  { code: "1010", name: "Bank account", type: "asset", key: "bank" },
  { code: "1100", name: "Accounts receivable", type: "asset", key: "receivable" },
  { code: "1200", name: "GST input credit", type: "asset", key: "gst_input" },
  { code: "1300", name: "Advances and deposits", type: "asset" },
  { code: "1500", name: "Equipment and fixed assets", type: "asset" },
  { code: "2000", name: "Accounts payable", type: "liability", key: "payable" },
  { code: "2100", name: "GST payable (output)", type: "liability", key: "gst_output" },
  { code: "2200", name: "TDS payable", type: "liability" },
  { code: "2300", name: "Loans", type: "liability" },
  { code: "3000", name: "Owner's capital", type: "equity", key: "capital" },
  { code: "3100", name: "Retained earnings", type: "equity", key: "retained" },
  { code: "3200", name: "Owner's drawings", type: "equity" },
  { code: "4000", name: "Sales", type: "income", key: "sales" },
  { code: "4100", name: "Other income", type: "income" },
  { code: "5000", name: "Purchases and cost of goods", type: "expense", key: "purchases" },
  { code: "5100", name: "Rent", type: "expense" },
  { code: "5200", name: "Salaries and wages", type: "expense" },
  { code: "5300", name: "Utilities", type: "expense" },
  { code: "5400", name: "Travel and transport", type: "expense" },
  { code: "5500", name: "Professional fees", type: "expense" },
  { code: "5600", name: "Bank charges and interest", type: "expense" },
  { code: "5900", name: "Other expenses", type: "expense" },
];

export async function seedChart(db: pg.PoolClient, businessId: string): Promise<void> {
  await db.query(
    `INSERT INTO ledger_accounts (business_id, code, name, type, system_key)
     SELECT $1, c, n, t, k FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS x(c, n, t, k)`,
    [
      businessId,
      DEFAULT_CHART.map((a) => a.code),
      DEFAULT_CHART.map((a) => a.name),
      DEFAULT_CHART.map((a) => a.type),
      DEFAULT_CHART.map((a) => a.key ?? null),
    ],
  );
}
