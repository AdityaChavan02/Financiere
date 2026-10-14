import type { FastifyInstance } from "fastify";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  /** Liveness + database reachability. Used by Docker's healthcheck and the load balancer. */
  app.get("/health", { config: { rateLimit: false } }, async (_request, reply) => {
    try {
      await app.pool.query("SELECT 1");
      return { status: "ok" };
    } catch {
      return reply.status(503).send({ status: "database_unreachable" });
    }
  });
}
