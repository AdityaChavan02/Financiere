/**
 * The people in the household: who they are, what they may do, and how new people join.
 * No mail server is assumed. An invitation or a password-reset gives the owner a link to hand over;
 * its token exists only in that response and is stored hashed.
 */
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireInteractive, requireRole } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { hashToken } from "../security.js";

const ROLES = ["admin", "member", "viewer"] as const;

export async function memberRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.disabled, u.created_at AS "createdAt",
              (u.totp_enabled_at IS NOT NULL) AS "twoStep",
              (SELECT max(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS "lastSeenAt"
         FROM users u WHERE u.household_id = $1 ORDER BY u.created_at`,
      [a.householdId],
    );
    const canManage = a.role === "owner" || a.role === "admin";
    const inv = canManage
      ? await pool.query(
          `SELECT id, email, role, created_at AS "createdAt", expires_at AS "expiresAt"
             FROM invitations
            WHERE household_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
            ORDER BY created_at DESC`,
          [a.householdId],
        )
      : { rows: [] };
    return { members: rows, invitations: inv.rows, canManage };
  });

  app.post("/invitations", async (request, reply) => {
    const a = requireInteractive(request);
    requireRole(request, "owner", "admin");
    const body = z
      .object({
        email: z.string().trim().toLowerCase().email().max(254),
        role: z.enum(ROLES),
      })
      .parse(request.body);
    if (body.role === "admin" && a.role !== "owner") throw forbidden("Only the owner can invite an admin");
    const exists = await pool.query("SELECT 1 FROM users WHERE lower(email) = $1", [body.email]);
    if (exists.rowCount) throw conflict("There is already a person with that email");
    const token = randomBytes(32).toString("base64url");
    await pool.query(
      `UPDATE invitations SET revoked_at = now()
        WHERE household_id = $1 AND lower(email) = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [a.householdId, body.email],
    );
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO invitations (household_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '7 days') RETURNING id`,
      [a.householdId, body.email, body.role, hashToken(token), a.userId],
    );
    await audit(pool, request, "member.invited", "invitation", rows[0]?.id ?? "", {
      email: body.email,
      role: body.role,
    });
    return reply.status(201).send({
      id: rows[0]?.id,
      path: `/join?token=${token}`,
      note: "Give this link to them. It works once and expires in 7 days.",
    });
  });

  app.delete<{ Params: { id: string } }>("/invitations/:id", async (request) => {
    const a = requireInteractive(request);
    requireRole(request, "owner", "admin");
    const r = await pool.query(
      `UPDATE invitations SET revoked_at = now()
        WHERE id = $1 AND household_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [request.params.id, a.householdId],
    );
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  async function loadTarget(householdId: string, id: string) {
    const { rows } = await pool.query<{ id: string; role: string; disabled: boolean; email: string }>(
      "SELECT id, role, disabled, email FROM users WHERE id = $1 AND household_id = $2",
      [id, householdId],
    );
    const t = rows[0];
    if (!t) throw notFound("Person not found");
    return t;
  }

  /** Owners may change anyone but themselves; admins only members and viewers. */
  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireInteractive(request);
    requireRole(request, "owner", "admin");
    const body = z
      .object({ role: z.enum(ROLES).optional(), disabled: z.boolean().optional() })
      .refine((b) => b.role !== undefined || b.disabled !== undefined, "Nothing to change")
      .parse(request.body);
    const t = await loadTarget(a.householdId, request.params.id);
    if (t.id === a.userId) throw badRequest("Change your own access from another owner or admin account");
    if (t.role === "owner") throw forbidden("The owner can not be changed here");
    if (a.role === "admin" && (t.role === "admin" || body.role === "admin"))
      throw forbidden("Only the owner can change an admin");
    await withTransaction(pool, async (c) => {
      if (body.role !== undefined)
        await c.query("UPDATE users SET role = $2 WHERE id = $1", [t.id, body.role]);
      if (body.disabled !== undefined) {
        await c.query("UPDATE users SET disabled = $2 WHERE id = $1", [t.id, body.disabled]);
        if (body.disabled) {
          await c.query("DELETE FROM sessions WHERE user_id = $1", [t.id]);
          await c.query("UPDATE api_keys SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [
            t.id,
          ]);
        }
      }
    });
    await audit(pool, request, "member.changed", "user", t.id, body);
    return { ok: true };
  });

  /** A one-time link to choose a new password, for someone who is locked out. */
  app.post<{ Params: { id: string } }>("/:id/reset-link", async (request, reply) => {
    const a = requireInteractive(request);
    requireRole(request, "owner", "admin");
    const t = await loadTarget(a.householdId, request.params.id);
    if (t.id === a.userId) throw badRequest("Use Change password for your own account");
    if (t.role === "owner") throw forbidden("The owner resets their own password from their settings");
    if (a.role === "admin" && t.role === "admin") throw forbidden("Only the owner can reset an admin");
    const token = randomBytes(32).toString("base64url");
    await pool.query(
      `INSERT INTO password_resets (token_hash, user_id, created_by, expires_at)
       VALUES ($1, $2, $3, now() + interval '24 hours')`,
      [hashToken(token), t.id, a.userId],
    );
    await audit(pool, request, "member.reset_link_issued", "user", t.id);
    return reply.status(201).send({
      path: `/reset?token=${token}`,
      note: "Give this link to them. It works once and expires in 24 hours.",
    });
  });
}
