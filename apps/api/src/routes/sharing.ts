/**
 * Who can see an account. By default an account belongs to the whole household. Making it private
 * hides it (and everything in it: transactions, balances, reports, budgets) from everyone except its
 * owner and the people it is shared with, each as "can see" or "can change". Household owners and
 * admins get no special access to a private account.
 */
import { Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireInteractive, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, forbidden, notFound } from "../errors.js";

const Sharing = z.object({
  visibility: z.enum(["household", "private"]),
  shares: z
    .array(z.object({ userId: Uuid, permission: z.enum(["read", "edit"]) }))
    .max(20)
    .default([]),
});

export async function sharingRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  async function present(householdId: string, viewerId: string, id: string) {
    const acct = await pool.query<{
      visibility: string;
      owner_user_id: string | null;
      owner_name: string | null;
    }>(
      `SELECT a.visibility, a.owner_user_id, u.name AS owner_name
         FROM accounts a LEFT JOIN users u ON u.id = a.owner_user_id
        WHERE a.id = $1 AND a.household_id = $2 AND ($3::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($3::uuid)))`,
      [id, householdId, viewerId],
    );
    const a = acct.rows[0];
    if (!a) throw notFound("Account not found");
    const shares = await pool.query(
      `SELECT s.user_id AS "userId", u.name, s.permission
         FROM account_shares s JOIN users u ON u.id = s.user_id
        WHERE s.account_id = $1 ORDER BY lower(u.name)`,
      [id],
    );
    return {
      visibility: a.visibility,
      owner: a.owner_user_id ? { userId: a.owner_user_id, name: a.owner_name ?? "" } : null,
      shares: shares.rows,
      canManage: a.owner_user_id === viewerId,
    };
  }

  /**
   * One page that answers "who can see what of mine": each account I own with its visibility and the people it is shared with,
   * whether the household owner or an admin can see it (only if it is shared with the household or with them), what others have
   * shared with me, and the recent changes to sharing. Nothing here widens anyone's access.
   */
  app.get("/access-overview", async (request) => {
    const a = requireAuth(request);
    const mine = await pool.query<{ id: string; name: string; visibility: string }>(
      `SELECT id, name, visibility FROM accounts
        WHERE household_id = $1 AND owner_user_id = $2 AND NOT archived ORDER BY lower(name)`,
      [a.householdId, a.userId],
    );
    const ids = mine.rows.map((r) => r.id);
    const shares = ids.length
      ? await pool.query<{ account_id: string; user_id: string; name: string; permission: string; role: string }>(
          `SELECT s.account_id, s.user_id, u.name, s.permission, u.role
             FROM account_shares s JOIN users u ON u.id = s.user_id WHERE s.account_id = ANY($1::uuid[]) ORDER BY lower(u.name)`,
          [ids],
        )
      : { rows: [] };
    const heads = await pool.query<{ id: string; name: string }>(
      "SELECT id, name FROM users WHERE household_id = $1 AND NOT disabled AND role IN ('owner','admin') AND id <> $2",
      [a.householdId, a.userId],
    );
    const sharedWithMe = await pool.query(
      `SELECT x.id, x.name, u.name AS "ownerName", s.permission
         FROM account_shares s JOIN accounts x ON x.id = s.account_id JOIN users u ON u.id = x.owner_user_id
        WHERE s.user_id = $1 AND x.household_id = $2 AND NOT x.archived ORDER BY lower(x.name)`,
      [a.userId, a.householdId],
    );
    const changes = ids.length
      ? await pool.query(
          `SELECT e.at, e.entity_id AS "accountId", x.name AS "accountName", u.name AS "by", e.detail
             FROM audit_events e LEFT JOIN accounts x ON x.id::text = e.entity_id LEFT JOIN users u ON u.id = e.user_id
            WHERE e.household_id = $1 AND e.action = 'account.sharing' AND e.entity_id = ANY($2::text[])
            ORDER BY e.at DESC LIMIT 30`,
          [a.householdId, ids],
        )
      : { rows: [] };
    return {
      accounts: mine.rows.map((r) => {
        const sh = shares.rows.filter((s) => s.account_id === r.id);
        return {
          id: r.id,
          name: r.name,
          visibility: r.visibility,
          sharedWith: sh.map((s) => ({ userId: s.user_id, name: s.name, permission: s.permission })),
          // the head of the household sees a private account only when it was shared with them by name
          headsWhoSee: heads.rows
            .filter((h) => r.visibility === "household" || sh.some((s) => s.user_id === h.id))
            .map((h) => h.name),
        };
      }),
      heads: heads.rows.map((h) => h.name),
      sharedWithMe: sharedWithMe.rows,
      changes: changes.rows,
    };
  });

  app.get<{ Params: { id: string } }>("/:id/sharing", async (request) => {
    const a = requireAuth(request);
    return present(a.householdId, a.userId, Uuid.parse(request.params.id));
  });

  app.put<{ Params: { id: string } }>("/:id/sharing", async (request) => {
    const a = requireInteractive(request);
    requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const body = Sharing.parse(request.body);

    const { rows } = await pool.query<{ owner_user_id: string | null; visibility: string }>(
      "SELECT owner_user_id, visibility FROM accounts WHERE id = $1 AND household_id = $2 AND ($3::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($3::uuid)))",
      [id, a.householdId, a.userId],
    );
    const cur = rows[0];
    if (!cur) throw notFound("Account not found");
    // an account created before sharing existed has no owner; the household owner or an admin may claim it
    const claiming = cur.owner_user_id === null;
    if (claiming && a.role !== "owner" && a.role !== "admin")
      throw forbidden("Ask the household owner to set who this account belongs to");
    if (!claiming && cur.owner_user_id !== a.userId)
      throw forbidden("Only the account's owner can change sharing");

    const ownerId = cur.owner_user_id ?? a.userId;
    const ids = [...new Set(body.shares.map((s) => s.userId))];
    if (ids.length !== body.shares.length) throw badRequest("Each person can be listed once");
    if (ids.includes(ownerId)) throw badRequest("The owner already has full access");
    if (ids.length > 0) {
      const ok = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM users WHERE household_id = $1 AND NOT disabled AND id = ANY($2::uuid[])",
        [a.householdId, ids],
      );
      if (Number(ok.rows[0]?.n ?? 0) !== ids.length)
        throw badRequest("Share only with people in this household");
    }

    await withTransaction(pool, async (db) => {
      await db.query("UPDATE accounts SET visibility = $2, owner_user_id = $3 WHERE id = $1", [
        id,
        body.visibility,
        ownerId,
      ]);
      await db.query("DELETE FROM account_shares WHERE account_id = $1", [id]);
      // sharing only means something for a private account
      if (body.visibility === "private") {
        for (const s of body.shares) {
          await db.query("INSERT INTO account_shares (account_id, user_id, permission) VALUES ($1,$2,$3)", [
            id,
            s.userId,
            s.permission,
          ]);
        }
      }
    });
    await audit(pool, request, "account.sharing", "account", id, {
      visibility: body.visibility,
      shares: body.visibility === "private" ? body.shares.length : 0,
    });
    return present(a.householdId, a.userId, id);
  });
}
