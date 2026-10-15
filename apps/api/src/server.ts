import { buildApp } from "./app.js";
import { backfillIcons } from "./category-catalogue-service.js";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { type Embedder, embeddingsSyncHandler, HttpEmbedder } from "./embeddings.js";
import { fxRefreshHandler } from "./fx-service.js";
import { enqueue, startWorker } from "./jobs.js";
import { recurringMaintainHandler } from "./recurring-service.js";

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const embedder: Embedder | null =
  config.LLM_BASE_URL && config.EMBEDDING_MODEL
    ? new HttpEmbedder(config.LLM_BASE_URL, config.EMBEDDING_MODEL, config.LLM_API_KEY)
    : null;

// the schema is part of the release: migrate before accepting traffic
const result = await migrate(pool);
await backfillIcons(pool); // categories still on the placeholder icon get a fitting one
const app = await buildApp({ config, pool });
if (result.applied.length > 0) app.log.info({ applied: result.applied }, "migrations applied");

// background work (OCR, embeddings, reports...) registers its handlers here as features land
const worker = config.RUN_WORKER
  ? startWorker(
      pool,
      {
        "fx.refresh": fxRefreshHandler({ enabled: config.FX_PROVIDER !== "off" }),
        "recurring.maintain": recurringMaintainHandler,
        "embeddings.sync": embeddingsSyncHandler(embedder),
      },
      { log: (msg, extra) => app.log.warn(extra ?? {}, msg) },
    )
  : null;

// the first daily run is queued at start-up; each run queues the next
if (config.RUN_WORKER) await enqueue(pool, "recurring.maintain", {}, { dedupeKey: "daily" });
if (config.RUN_WORKER && embedder) await enqueue(pool, "embeddings.sync", {}, { dedupeKey: "hourly" });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await worker?.stop();
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ port: config.PORT, host: config.HOST });
