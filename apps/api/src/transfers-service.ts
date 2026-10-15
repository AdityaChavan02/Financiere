/**
 * Transfers between a household's own accounts: linking two transactions, unlinking, and finding pairs
 * automatically. A linked pair is kept out of income and spending; paying a loan or moving money into
 * investments is the exception the `kind` of the outgoing leg expresses.
 */
import {
  isAmbiguous,
  pairKey,
  pickRate,
  pickTransfers,
  type TransferLeg,
  transferCandidates,
  transferKindFor,
} from "@financer/core";
import type pg from "pg";
import { badRequest, conflict } from "./errors.js";
import { loadRates } from "./fx-service.js";

type Db = Pick<pg.Pool, "query">;

/** Days between a debit and its credit that still count as one transfer. */
export const TRANSFER_WINDOW_DAYS = 4;
/** Allowed gap between the converted and the received amount for cross-currency transfers. */
export const TRANSFER_TOLERANCE_BP = 1000;

interface LegRow {
  id: string;
  household_id: string;
  account_id: string;
  amount_minor: string;
  posted_on: string;
  currency: string;
  account_kind: string;
  is_transfer: boolean;
  is_split: boolean;
  excluded: boolean;
  kind: string;
}

async function loadLeg(db: Db, householdId: string, id: string): Promise<LegRow | undefined> {
  const { rows } = await db.query<LegRow>(
    `SELECT t.id, t.household_id, t.account_id, t.amount_minor::text, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on,
            trim(a.currency) AS currency, a.kind AS account_kind, t.is_transfer, t.is_split, t.excluded, t.kind
       FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.id = $1 AND t.household_id = $2`,
    [id, householdId],
  );
  return rows[0];
}

/** Link an outgoing and an incoming transaction as one transfer. Throws a friendly error when they do not fit. */
export async function linkTransfer(
  db: Db,
  householdId: string,
  inflowId: string,
  outflowId: string,
  opts: { source: "manual" | "auto"; status: "pending" | "confirmed"; today: string },
): Promise<string> {
  const inflow = await loadLeg(db, householdId, inflowId);
  const outflow = await loadLeg(db, householdId, outflowId);
  if (!inflow || !outflow) throw badRequest("One of those transactions does not exist");
  if (BigInt(inflow.amount_minor) <= 0n || BigInt(outflow.amount_minor) >= 0n) {
    throw badRequest("A transfer is one outgoing and one incoming transaction");
  }
  if (inflow.account_id === outflow.account_id) throw badRequest("Both legs are in the same account");
  if (inflow.is_transfer || outflow.is_transfer) throw conflict("One of those is already part of a transfer");
  if (inflow.is_split || outflow.is_split) throw badRequest("Remove the split before linking a transfer");

  const days =
    Math.abs(Date.parse(`${inflow.posted_on}T00:00:00Z`) - Date.parse(`${outflow.posted_on}T00:00:00Z`)) /
    86_400_000;
  if (days > TRANSFER_WINDOW_DAYS * 2)
    throw badRequest("These two are too far apart in time to be one transfer");

  const outAbs = -BigInt(outflow.amount_minor);
  const inAmt = BigInt(inflow.amount_minor);
  if (inflow.currency === outflow.currency) {
    if (inAmt !== outAbs) throw badRequest("The amounts differ, so these are not the same movement of money");
  } else {
    const rates = await loadRates(db, householdId, outflow.posted_on, 30);
    const hit = pickRate(rates, outflow.currency, inflow.currency, outflow.posted_on, 30);
    if (!hit)
      throw badRequest(
        `Add a ${outflow.currency} to ${inflow.currency} exchange rate first, so the amounts can be checked`,
      );
    const candidates = transferCandidates(
      [
        {
          id: outflow.id,
          accountId: outflow.account_id,
          currency: outflow.currency,
          date: outflow.posted_on,
          amountMinor: BigInt(outflow.amount_minor),
        },
        {
          id: inflow.id,
          accountId: inflow.account_id,
          currency: inflow.currency,
          date: inflow.posted_on,
          amountMinor: inAmt,
        },
      ],
      { windowDays: 30, rateFor: () => hit.rate, toleranceBp: TRANSFER_TOLERANCE_BP },
    );
    if (candidates.length === 0)
      throw badRequest("The amounts are too far from the exchange rate to be one transfer");
  }

  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO transfers (household_id, inflow_transaction_id, outflow_transaction_id, status, source)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [householdId, inflowId, outflowId, opts.status, opts.source],
  );
  const id = rows[0]?.id as string;
  const outKind = transferKindFor(inflow.account_kind, outflow.account_kind);
  await db.query(
    `UPDATE transactions SET is_transfer = true, transfer_group = $1, updated_at = now(),
            kind = CASE WHEN id = $3 THEN $4 ELSE kind END
      WHERE id = ANY($2::uuid[])`,
    [id, [inflowId, outflowId], outflowId, outKind],
  );
  return id;
}

/** Turn a transfer back into two ordinary transactions. */
export async function unlinkTransfer(
  db: Db,
  householdId: string,
  transferId: string,
): Promise<{ inflow: string; outflow: string } | null> {
  const { rows } = await db.query<{ inflow: string; outflow: string }>(
    `DELETE FROM transfers WHERE id = $1 AND household_id = $2
     RETURNING inflow_transaction_id::text AS inflow, outflow_transaction_id::text AS outflow`,
    [transferId, householdId],
  );
  const t = rows[0];
  if (!t) return null;
  await db.query(
    `UPDATE transactions SET is_transfer = false, transfer_group = NULL, updated_at = now(),
            kind = CASE WHEN kind IN ('cc_payment','loan_payment','investment_contribution') THEN 'standard' ELSE kind END
      WHERE id = ANY($1::uuid[])`,
    [[t.inflow, t.outflow]],
  );
  return t;
}

export interface AutoMatchResult {
  matched: number;
  ambiguous: number;
}

/**
 * Pair up unlinked transactions that are plainly two sides of one transfer. Every pair is created
 * `pending`, so a person confirms it (or rejects it, which is remembered); until then both legs are
 * already kept out of spending, which is what a transfer is.
 */
export async function autoMatchTransfers(
  db: Db,
  householdId: string,
  today: string,
  accountId?: string,
): Promise<AutoMatchResult> {
  const { rows } = await db.query<{
    id: string;
    account_id: string;
    amount_minor: string;
    posted_on: string;
    currency: string;
  }>(
    `SELECT t.id, t.account_id, t.amount_minor::text, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, trim(a.currency) AS currency
       FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.household_id = $1 AND NOT t.is_transfer AND NOT t.excluded AND NOT t.is_split
        AND t.kind IN ('standard','cc_payment','loan_payment') AND t.amount_minor <> 0
        AND t.posted_on >= $2::date - 400 AND NOT a.archived AND a.kind NOT IN ('property','vehicle','other_asset','other_liability','other')
      ORDER BY t.posted_on DESC LIMIT 20000`,
    [householdId, today],
  );
  if (rows.length < 2) return { matched: 0, ambiguous: 0 };
  const legs: TransferLeg[] = rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    currency: r.currency,
    date: r.posted_on,
    amountMinor: BigInt(r.amount_minor),
  }));

  const rej = await db.query<{ i: string; o: string }>(
    "SELECT inflow_transaction_id::text AS i, outflow_transaction_id::text AS o FROM rejected_transfers WHERE household_id = $1",
    [householdId],
  );
  const rejected = new Set(rej.rows.map((r) => pairKey(r.i, r.o)));
  const rates = await loadRates(db, householdId, today, 400);

  let cands = transferCandidates(legs, {
    windowDays: TRANSFER_WINDOW_DAYS,
    rejected,
    toleranceBp: TRANSFER_TOLERANCE_BP,
    rateFor: (from, to, date) => pickRate(rates, from, to, date, 7)?.rate ?? null,
  });
  if (accountId) {
    const ids = new Set(legs.filter((l) => l.accountId === accountId).map((l) => l.id));
    cands = cands.filter((c) => ids.has(c.inflowId) || ids.has(c.outflowId));
  }
  const picked = pickTransfers(cands);
  let matched = 0;
  let ambiguous = 0;
  for (const p of picked) {
    if (isAmbiguous(p, cands)) ambiguous++;
    try {
      await linkTransfer(db, householdId, p.inflowId, p.outflowId, {
        source: "auto",
        status: "pending",
        today,
      });
      matched++;
    } catch (err) {
      // a pair that no longer fits (edited, linked elsewhere in the meantime) is simply skipped
      if ((err as { code?: string }).code === "23505") continue;
      if (err instanceof Error && "status" in err) continue;
      throw err;
    }
  }
  return { matched, ambiguous };
}
