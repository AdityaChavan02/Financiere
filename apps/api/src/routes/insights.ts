/** Insights: one list of things worth noticing, from the shared insight service, and what a person did with them. */
import { IsoDateString } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { dataQuality } from "../data-quality.js";
import { computeInsights, INSIGHT_KINDS } from "../insights-service.js";

const Dismiss = z.object({
  id: z.string().min(1).max(200),
  /** put it off for this many days; leave out to dismiss it for good */
  days: z.number().int().min(1).max(365).optional(),
});

export async function insightRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;
  app.get("/api/insights", async (request) => {
    const a = requireAuth(request);
    const result = await computeInsights(pool, a);
    return {
      ...result,
      kinds: INSIGHT_KINDS,
      // how far to trust the figures: unsorted share, foreign lines with no rate, how recent the books are
      dataQuality: await dataQuality(pool, { householdId: a.householdId, userId: a.userId }, result.asOf),
    };
  });

  /** "This is wrong" or "not now": the same insight stays away, for good or for a number of days. */
  app.post("/api/insights/dismiss", async (request, reply) => {
    const a = requireAuth(request);
    const b = Dismiss.parse(request.body);
    const until = b.days
      ? new Date(Date.now() + b.days * 86_400_000).toLocaleDateString("en-CA", {
          timeZone: a.settings.timezone,
        })
      : null;
    IsoDateString.optional().parse(until ?? undefined);
    await pool.query(
      `INSERT INTO insight_dismissals (household_id, user_id, insight_key, state, until)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, insight_key) DO UPDATE SET state = EXCLUDED.state, until = EXCLUDED.until, created_at = now()`,
      [a.householdId, a.userId, b.id, b.days ? "snoozed" : "dismissed", until],
    );
    return reply.code(204).send();
  });

  /** Bring a dismissed insight back. */
  app.delete("/api/insights/dismiss", async (request, reply) => {
    const a = requireAuth(request);
    const { id } = z.object({ id: z.string().min(1).max(200) }).parse(request.query);
    await pool.query("DELETE FROM insight_dismissals WHERE user_id = $1 AND insight_key = $2", [
      a.userId,
      id,
    ]);
    return reply.code(204).send();
  });
}
