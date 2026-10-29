/**
 * The Help form. A message is stored on this computer, marked "waiting", and never sent anywhere: there is no outside
 * address yet, and nothing would be sent without the person pressing Send. Every signed-in person may write one,
 * viewers included (it is not household data). The text is data: it is stored and shown as plain text, never run.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";

const MAX_SHOT_BYTES = 1024 * 1024;
/** A person can leave this many messages an hour and a day; more is a script, not a person. Counted per person, because on a
 * single computer every request (the assistant's included) arrives from the same address. */
const HOURLY_LIMIT = 20;
const DAILY_LIMIT = 50;

// control characters other than newline and tab are dropped, so a message cannot smuggle terminal or log tricks
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();

const Body = z.object({
  kind: z.enum(["question", "suggestion", "improvement", "error"]),
  message: z.string().transform(clean).pipe(z.string().min(1, "Write a message").max(2000)),
  screen: z.string().transform(clean).pipe(z.string().max(200)).default(""),
  appVersion: z.string().transform(clean).pipe(z.string().max(40)).default(""),
  via: z.enum(["form", "warren"]).default("form"),
  screenshot: z.object({ base64: z.string().max(1_500_000) }).optional(),
});

/** PNG or JPEG, judged by the bytes themselves and not by what the browser said it was. */
function isImage(b: Buffer): boolean {
  return (
    (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
  );
}

export async function feedbackRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.post(
    "/",
    { bodyLimit: 2 * 1024 * 1024 },
    async (request, reply) => {
      const a = requireAuth(request);
      const input = Body.parse(request.body);
      let shot: Buffer | null = null;
      if (input.screenshot) {
        const raw = Buffer.from(input.screenshot.base64, "base64");
        if (raw.length === 0 || raw.length > MAX_SHOT_BYTES)
          throw badRequest("The screenshot must be 1 MB or smaller");
        if (!isImage(raw)) throw badRequest("The screenshot must be a PNG or JPEG picture");
        shot = raw;
      }
      const recent = await pool.query<{ hour: number; day: number }>(
        `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour')::int AS hour, count(*)::int AS day
           FROM feedback_messages WHERE user_id = $1 AND created_at > now() - interval '1 day'`,
        [a.userId],
      );
      if ((recent.rows[0]?.hour ?? 0) >= HOURLY_LIMIT || (recent.rows[0]?.day ?? 0) >= DAILY_LIMIT)
        return reply
          .status(429)
          .send({ error: { code: "rate_limited", message: "That is enough messages for now. Try again later." } });
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO feedback_messages (household_id, user_id, kind, message, screen, app_version, via)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [a.householdId, a.userId, input.kind, input.message, input.screen, input.appVersion, input.via],
      );
      const id = rows[0]?.id as string;
      if (shot) {
        await pool.query("UPDATE feedback_messages SET screenshot_enc = $2 WHERE id = $1", [
          id,
          app.cipher.encryptBuffer(shot, `feedback.${id}`),
        ]);
      }
      await audit(pool, request, "feedback.save", "feedback", id, { kind: input.kind, via: input.via });
      return reply.status(201).send({ id, status: "waiting" });
    },
  );

  /** The person's own messages, newest first. Nobody else's, whatever their role. */
  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT id, kind, message, screen, app_version AS "appVersion", via, status, created_at AS "createdAt",
              screenshot_enc IS NOT NULL AS "hasScreenshot"
         FROM feedback_messages WHERE user_id = $1 AND household_id = $2 ORDER BY created_at DESC LIMIT 200`,
      [a.userId, a.householdId],
    );
    return { messages: rows };
  });

  /** A message that has not been sent can be taken back. */
  app.delete<{ Params: { id: string } }>("/:id", async (request, reply) => {
    const a = requireAuth(request);
    const gone = await pool.query(
      "DELETE FROM feedback_messages WHERE id = $1 AND user_id = $2 AND household_id = $3 AND status = 'waiting'",
      [request.params.id, a.userId, a.householdId],
    );
    if (!gone.rowCount) throw notFound("Message not found");
    return reply.status(204).send();
  });
}
