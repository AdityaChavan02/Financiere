/**
 * What a person has agreed to, what the assistant may do with their records, and the right to leave: export
 * everything (the export and backup routes) or erase the whole household, with a receipt as proof.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireInteractive, SESSION_COOKIE } from "../app.js";
import { clearAssistantMemoryVectors } from "../assistant-memory.js";
import { audit } from "../audit.js";
import { eraseHousehold } from "../erasure-service.js";
import { badRequest, forbidden, HttpError } from "../errors.js";
import { verifyPassword } from "../security.js";

const ConsentBody = z.object({
  kind: z.enum(["terms", "privacy", "assistant_model"]),
  granted: z.boolean(),
});

const EraseBody = z.object({
  password: z.string().min(1).max(200),
  /** typed by the person: "delete" followed by the household name, so it cannot be a stray click */
  confirm: z.string().trim().min(1).max(200),
});

export async function privacyRoutes(app: FastifyInstance): Promise<void> {
  const { pool, config, blobs } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query<{ kind: string; version: string; granted: boolean; at: Date }>(
      `SELECT DISTINCT ON (kind) kind, version, granted, at FROM consents
        WHERE user_id = $1 ORDER BY kind, at DESC`,
      [a.userId],
    );
    const h = await pool.query<{ name: string }>("SELECT name FROM households WHERE id = $1", [
      a.householdId,
    ]);
    return {
      noticeVersion: config.NOTICE_VERSION,
      consents: rows.map((r) => ({
        kind: r.kind,
        version: r.version,
        granted: r.granted,
        at: r.at.toISOString(),
      })),
      assistant: {
        modelAvailable: Boolean(config.LLM_BASE_URL && config.LLM_MODEL),
        modelEnabled: a.settings.assistantUsesModel,
        /** exactly what leaves the app when the language model is used, so the choice is an informed one */
        sends: [
          "your question and the last few messages of the conversation",
          "the relevant saved assistant memories you have chosen to keep",
          "the records the assistant looks up to answer: transactions, balances, bills, goals and plan figures you can see",
          "payee names, notes and categories, when search by meaning is on",
        ],
        goesTo: config.LLM_BASE_URL ? new URL(config.LLM_BASE_URL).host : null,
      },
      household: { name: h.rows[0]?.name ?? "" },
    };
  });

  app.post("/consent", async (request) => {
    const a = requireInteractive(request);
    const body = ConsentBody.parse(request.body);
    if (body.kind === "assistant_model" && a.role !== "owner" && a.role !== "admin") {
      // the language model is a household-wide choice made by an owner or admin
      throw forbidden("Only an owner or admin can change this");
    }
    await pool.query(
      "INSERT INTO consents (household_id, user_id, kind, version, granted) VALUES ($1,$2,$3,$4,$5)",
      [a.householdId, a.userId, body.kind, config.NOTICE_VERSION, body.granted],
    );
    if (body.kind === "assistant_model") {
      await pool.query(
        `INSERT INTO household_settings (household_id, settings, updated_by)
         VALUES ($1, jsonb_build_object('assistantUsesModel', $2::boolean), $3)
         ON CONFLICT (household_id) DO UPDATE
           SET settings = household_settings.settings || jsonb_build_object('assistantUsesModel', $2::boolean),
               updated_at = now(), updated_by = $3`,
        [a.householdId, body.granted, a.userId],
      );
      if (!body.granted) await clearAssistantMemoryVectors(app, a.householdId);
    }
    await audit(pool, request, "privacy.consent", "user", a.userId, {
      kind: body.kind,
      granted: body.granted,
    });
    return { ok: true };
  });

  /** Erase the whole household. Owner only, signed in at the keyboard, password again, and the name typed. */
  app.delete("/household", async (request, reply) => {
    const a = requireInteractive(request);
    if (a.role !== "owner") throw forbidden("Only the owner can erase the household");
    const body = EraseBody.parse(request.body);
    const { rows } = await pool.query<{ password_hash: string | null; name: string }>(
      `SELECT u.password_hash, h.name FROM users u JOIN households h ON h.id = u.household_id WHERE u.id = $1`,
      [a.userId],
    );
    const row = rows[0];
    if (!row || !(await verifyPassword(row.password_hash, body.password))) {
      throw new HttpError(401, "invalid_credentials", "That password is not right");
    }
    if (body.confirm.toLowerCase() !== `delete ${row.name}`.toLowerCase()) {
      throw badRequest(`Type exactly: delete ${row.name}`);
    }
    const receipt = await eraseHousehold(pool, blobs, a.householdId);
    void reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { erased: true, receipt };
  });
}
