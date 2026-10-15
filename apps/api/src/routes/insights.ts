/** Insights: one list of things worth noticing, from the shared insight service. */
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../app.js";
import { computeInsights } from "../insights-service.js";

export async function insightRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;
  app.get("/api/insights", async (request) => computeInsights(pool, requireAuth(request)));
}
