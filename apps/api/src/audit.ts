import type { FastifyRequest } from "fastify";
import type { Queryable } from "./db.js";

/**
 * Append one row to the audit trail. Failures to audit must not hide the real result of a request,
 * but they are logged loudly: a silent gap in the audit log is the worst outcome.
 */
export async function audit(
  db: Queryable,
  request: FastifyRequest,
  action: string,
  entity = "",
  entityId = "",
  detail: Record<string, unknown> = {},
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO audit_events (household_id, user_id, action, entity, entity_id, detail, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        request.auth?.householdId ?? null,
        request.auth?.userId ?? null,
        action,
        entity,
        entityId,
        detail,
        request.ip,
      ],
    );
  } catch (err) {
    request.log.error({ err, action }, "audit write failed");
  }
}
