/**
 * A small work queue on PostgreSQL (no extra service to run).
 *
 * Producers call `enqueue`; a worker loop claims rows with FOR UPDATE SKIP LOCKED so any number of API
 * containers can work the same queue without double-processing. Failures retry with exponential backoff
 * up to `max_attempts`, then stay as `failed` with the last error for a human to look at.
 */
import { randomUUID } from "node:crypto";
import type pg from "pg";

export interface JobRow {
  id: string;
  household_id: string | null;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export type JobHandler = (job: JobRow, pool: pg.Pool) => Promise<Record<string, unknown> | undefined>;

export interface EnqueueOptions {
  householdId?: string | null;
  runAt?: Date;
  maxAttempts?: number;
  /** At most one queued/running job per (kind, dedupeKey): a second enqueue is a no-op. */
  dedupeKey?: string;
}

export async function enqueue(
  db: Pick<pg.Pool, "query">,
  kind: string,
  payload: Record<string, unknown> = {},
  opts: EnqueueOptions = {},
): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO jobs (household_id, kind, payload, run_at, max_attempts, dedupe_key)
     VALUES ($1, $2, $3, COALESCE($4, now()), COALESCE($5, 5), $6)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      opts.householdId ?? null,
      kind,
      payload,
      opts.runAt ?? null,
      opts.maxAttempts ?? null,
      opts.dedupeKey ?? null,
    ],
  );
  return rows[0]?.id ?? null;
}

/** Claim the next due job, or null. Jobs whose worker died (lock older than `staleAfterSec`) are reclaimed. */
export async function claim(pool: pg.Pool, workerId: string, staleAfterSec = 600): Promise<JobRow | null> {
  const { rows } = await pool.query<JobRow>(
    `UPDATE jobs SET status = 'running', locked_by = $1, locked_at = now(), attempts = attempts + 1
      WHERE id = (
        SELECT id FROM jobs
         WHERE (status = 'queued' AND run_at <= now())
            OR (status = 'running' AND locked_at < now() - make_interval(secs => $2))
         ORDER BY run_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1)
      RETURNING id, household_id, kind, payload, attempts, max_attempts`,
    [workerId, staleAfterSec],
  );
  return rows[0] ?? null;
}

export async function complete(pool: pg.Pool, id: string, result?: Record<string, unknown>): Promise<void> {
  await pool.query(
    "UPDATE jobs SET status = 'done', result = $2, finished_at = now(), locked_by = NULL WHERE id = $1",
    [id, result ?? null],
  );
}

/** Retry later with backoff (30s, 2m, 8m, ...), or give up once attempts are used up. */
export async function fail(pool: pg.Pool, job: JobRow, error: unknown): Promise<void> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  if (job.attempts >= job.max_attempts) {
    await pool.query(
      "UPDATE jobs SET status = 'failed', last_error = $2, finished_at = now(), locked_by = NULL WHERE id = $1",
      [job.id, message],
    );
    return;
  }
  const delaySec = 30 * 4 ** (job.attempts - 1);
  await pool.query(
    `UPDATE jobs SET status = 'queued', last_error = $2, locked_by = NULL,
            run_at = now() + make_interval(secs => $3) WHERE id = $1`,
    [job.id, message, delaySec],
  );
}

export interface Worker {
  stop(): Promise<void>;
}

/**
 * Start polling. `handlers` maps a job kind to its implementation; a job with no handler fails
 * immediately (a deploy that forgot to register one should be loud, not stuck).
 */
export function startWorker(
  pool: pg.Pool,
  handlers: Record<string, JobHandler>,
  opts: { pollMs?: number; log?: (msg: string, extra?: object) => void } = {},
): Worker {
  const workerId = `w-${randomUUID().slice(0, 8)}`;
  const pollMs = opts.pollMs ?? 2000;
  const log = opts.log ?? (() => undefined);
  let stopped = false;
  let current: Promise<void> = Promise.resolve();

  const loop = async () => {
    while (!stopped) {
      let job: JobRow | null = null;
      try {
        job = await claim(pool, workerId);
      } catch (err) {
        log("job claim failed", { err: String(err) });
      }
      if (!job) {
        await new Promise((r) => setTimeout(r, pollMs));
        continue;
      }
      const handler = handlers[job.kind];
      try {
        if (!handler) throw new Error(`no handler registered for job kind "${job.kind}"`);
        const result = await handler(job, pool);
        await complete(pool, job.id, result);
      } catch (err) {
        log("job failed", { kind: job.kind, id: job.id, err: String(err) });
        await fail(pool, job, err);
      }
    }
  };
  current = loop();
  return {
    async stop() {
      stopped = true;
      await current;
    },
  };
}
