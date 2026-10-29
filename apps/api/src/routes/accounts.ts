/**
 * Accounts and their balances. Balance = opening balance + sum of the account's transactions.
 * All SQL filters on the caller's household_id: an id from another household simply does not exist.
 */
import {
  AccountInput,
  AccountPatch,
  isSubtypeOf,
  LIABILITY_KIND_SET,
  parseAccountDetails,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { listAccountDetails } from "../account-details-service.js";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import type { Queryable } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";

interface AccountRow {
  id: string;
  name: string;
  kind: string;
  currency: string;
  institution: string;
  last4: string;
  opening_balance_minor: string;
  opening_date: string;
  archived: boolean;
  balance_minor: string;
  transaction_count: string;
  last_activity: string | null;
  owner_person_id: string | null;
  subtype: string;
  details: Record<string, unknown>;
  exclude_from_reports: boolean;
  notes: string;
  visibility: string;
  owner_user_id: string | null;
  can_edit: boolean;
}

const selectWithBalance = (viewerParam: number) => `
  SELECT a.id, a.name, a.kind, trim(a.currency) AS currency, a.institution, a.last4,
         a.opening_balance_minor::text, to_char(a.opening_date, 'YYYY-MM-DD') AS opening_date, a.archived,
         b.balance_minor::text AS balance_minor,
         COALESCE(t.tx_count, 0)::text AS transaction_count,
         (SELECT to_char(x.posted_on, 'YYYY-MM-DD') FROM transactions x WHERE x.account_id = a.id
           ORDER BY x.posted_on DESC, x.id DESC LIMIT 1) AS last_activity,
         a.owner_person_id, a.subtype, a.details, a.exclude_from_reports, a.notes,
         a.visibility, a.owner_user_id, acct_editable(a.id, $${viewerParam}) AS can_edit
    FROM accounts a
    JOIN account_balances b ON b.account_id = a.id
    LEFT JOIN account_totals t ON t.account_id = a.id`;

function present(r: AccountRow) {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    currency: r.currency,
    institution: r.institution,
    last4: r.last4,
    openingBalanceMinor: r.opening_balance_minor,
    openingDate: r.opening_date,
    archived: r.archived,
    balanceMinor: r.balance_minor,
    transactionCount: Number(r.transaction_count),
    lastActivity: r.last_activity,
    ownerPersonId: r.owner_person_id,
    subtype: r.subtype,
    details: r.details,
    excludeFromReports: r.exclude_from_reports,
    notes: r.notes,
    visibility: r.visibility,
    ownerUserId: r.owner_user_id,
    canEdit: r.can_edit,
  };
}

/** Subtype must belong to the kind, and details must match the kind's schema. */
function checkTypeFacts(kind: string, subtype: string, details: unknown): Record<string, unknown> {
  if (!isSubtypeOf(kind, subtype)) throw badRequest("That type does not belong to this kind of account");
  return parseAccountDetails(kind, details);
}

/**
 * Money owed is stored negative everywhere (net worth, balances, the owed figures). A positive opening balance on a
 * card or loan would silently turn a debt into an asset, so it is refused with the fix, never flipped for the person.
 */
function checkOwedSign(kind: string, openingMinor: string): void {
  if (LIABILITY_KIND_SET.has(kind) && BigInt(openingMinor) > 0n)
    throw badRequest("Money you owe is entered as a negative amount, for example -4000. Add the minus sign.");
}

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query<AccountRow>(
      `${selectWithBalance(2)} WHERE a.household_id = $1 AND ($2::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($2::uuid)))
        ORDER BY a.archived, a.kind, lower(a.name)`,
      [a.householdId, a.userId],
    );
    return { accounts: rows.map(present) };
  });

  /** What the bank printed on this account's statements. Masked unless `reveal=1` (writers only, and audited). */
  app.get<{ Params: { id: string }; Querystring: { reveal?: string; history?: string } }>("/:id/statement-details", async (request) => {
    const reveal = request.query.reveal === "1";
    const a = reveal ? requireWriter(request) : requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const ok = await pool.query("SELECT 1 FROM accounts WHERE id = $1 AND household_id = $2 AND id IN (SELECT visible_accounts($3::uuid))", [id, a.householdId, a.userId]);
    if (!ok.rowCount) throw notFound("Account not found");
    if (reveal) await audit(pool, request, "account.details.reveal", "account", id);
    return { details: await listAccountDetails(pool, app.cipher, a.householdId, id, { reveal, history: request.query.history === "1" }) };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = AccountInput.parse(request.body);
    await assertOwnPerson(pool, a.householdId, input.ownerPersonId);
    const details = checkTypeFacts(input.kind, input.subtype, input.details);
    checkOwedSign(input.kind, input.openingBalanceMinor);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO accounts (household_id, name, kind, currency, institution, last4, opening_balance_minor, opening_date,
                             owner_person_id, subtype, details, exclude_from_reports, notes,
                             owner_user_id, visibility)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [
        a.householdId,
        input.name,
        input.kind,
        input.currency,
        input.institution,
        input.last4,
        input.openingBalanceMinor,
        input.openingDate,
        input.ownerPersonId,
        input.subtype,
        JSON.stringify(details),
        input.excludeFromReports,
        input.notes,
        a.userId,
        input.visibility,
      ],
    );
    const id = rows[0]?.id as string;
    await audit(pool, request, "account.create", "account", id);
    const created = await pool.query<AccountRow>(`${selectWithBalance(2)} WHERE a.id = $1`, [id, a.userId]);
    return reply.status(201).send({ account: present(created.rows[0] as AccountRow) });
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const patch = AccountPatch.parse(request.body);
    const sets: string[] = [];
    const params: unknown[] = [];
    const col: Record<string, string> = {
      name: "name",
      kind: "kind",
      currency: "currency",
      institution: "institution",
      last4: "last4",
      openingBalanceMinor: "opening_balance_minor",
      openingDate: "opening_date",
      archived: "archived",
      ownerPersonId: "owner_person_id",
      details: "details",
      subtype: "subtype",
      excludeFromReports: "exclude_from_reports",
      notes: "notes",
    };
    if (patch.details !== undefined || patch.subtype !== undefined || patch.kind !== undefined) {
      const cur = await pool.query<{ kind: string; subtype: string; details: unknown }>(
        `SELECT kind, subtype, details FROM accounts
          WHERE id = $1 AND household_id = $2 AND (visibility = 'household' OR owner_user_id = $3)`,
        [id, a.householdId, a.userId],
      );
      const c = cur.rows[0];
      if (!c) throw notFound("Account not found");
      const kind = patch.kind ?? c.kind;
      const subtype = patch.subtype ?? (patch.kind !== undefined && patch.kind !== c.kind ? "" : c.subtype);
      const details = checkTypeFacts(
        kind,
        subtype,
        patch.details ?? (patch.kind !== undefined && patch.kind !== c.kind ? {} : c.details),
      );
      patch.subtype = subtype;
      patch.details = details;
    }
    if (patch.currency !== undefined || patch.kind !== undefined || patch.openingBalanceMinor !== undefined) {
      const cur = await pool.query<{ kind: string; currency: string; opening: string; used: string }>(
        `SELECT kind, trim(currency) AS currency, opening_balance_minor::text AS opening,
                (SELECT count(*) FROM transactions t WHERE t.account_id = a.id)::text AS used
           FROM accounts a
          WHERE id = $1 AND household_id = $2 AND (visibility = 'household' OR owner_user_id = $3)`,
        [id, a.householdId, a.userId],
      );
      const c = cur.rows[0];
      if (!c) throw notFound("Account not found");
      // the amounts already stored are in this currency: relabelling them would change what they mean
      if (patch.currency !== undefined && patch.currency !== c.currency && Number(c.used) > 0)
        throw conflict(
          "The currency cannot be changed once an account has transactions. Add a new account in the other currency.",
        );
      checkOwedSign(patch.kind ?? c.kind, patch.openingBalanceMinor ?? c.opening);
    }
    if (patch.ownerPersonId !== undefined) await assertOwnPerson(pool, a.householdId, patch.ownerPersonId);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      const column = col[k];
      if (!column) continue;
      params.push(k === "details" ? JSON.stringify(v) : v);
      sets.push(`${column} = $${params.length}`);
    }
    if (sets.length === 0) return { ok: true };
    params.push(id, a.householdId, a.userId);
    const res = await pool.query(
      `UPDATE accounts SET ${sets.join(", ")}
        WHERE id = $${params.length - 2} AND household_id = $${params.length - 1}
          AND (visibility = 'household' OR owner_user_id = $${params.length})`,
      params,
    );
    if (res.rowCount === 0) throw notFound("Account not found");
    await audit(pool, request, "account.update", "account", id, { fields: Object.keys(patch) });
    const updated = await pool.query<AccountRow>(`${selectWithBalance(2)} WHERE a.id = $1`, [id, a.userId]);
    return { account: present(updated.rows[0] as AccountRow) };
  });

  /** Delete only when empty; otherwise the user archives it (history stays intact). */
  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const mine = await pool.query(
      `SELECT 1 FROM accounts WHERE id = $1 AND household_id = $2
          AND (visibility = 'household' OR owner_user_id = $3)`,
      [id, a.householdId, a.userId],
    );
    if (!mine.rowCount) throw notFound("Account not found");
    const used = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM transactions WHERE account_id = $1 AND household_id = $2",
      [id, a.householdId],
    );
    if (Number(used.rows[0]?.n ?? 0) > 0)
      throw conflict("This account has transactions. Archive it instead.");
    const res = await pool.query("DELETE FROM accounts WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (res.rowCount === 0) throw notFound("Account not found");
    await audit(pool, request, "account.delete", "account", id);
    return { ok: true };
  });
}

async function assertOwnPerson(
  db: Queryable,
  householdId: string,
  personId: string | null | undefined,
): Promise<void> {
  if (!personId) return;
  const { rowCount } = await db.query("SELECT 1 FROM people WHERE id = $1 AND household_id = $2", [
    personId,
    householdId,
  ]);
  if (!rowCount) throw badRequest("That person does not exist");
}
