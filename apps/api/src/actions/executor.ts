/**
 * Runs an action on behalf of the current user and records it.
 *
 * Execution goes through the real HTTP route (an in-process `inject` carrying the caller's own session),
 * so permissions, validation, tenant scoping and the audit trail are exactly what the UI gets. There is
 * deliberately no second code path an agent could take around a rule.
 *
 * Confirmation policy: a person clicking in the UI runs actions directly. An agent (or voice, or CLI)
 * may run low-risk reads at once; anything that changes data is stored as a `proposed` run and waits for
 * the user to confirm it explicitly.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth } from "../app.js";
import { badRequest, forbidden, notFound } from "../errors.js";
import type { ActionDef, ActionRegistry, ActionSource } from "./registry.js";

export interface RunResult {
  status: "succeeded" | "proposed" | "failed";
  runId: string;
  output?: unknown;
  error?: string;
  /** Present when status is `proposed`: what will happen if the user confirms. */
  proposal?: { action: string; description: string; riskClass: string; input: unknown };
}

function fill(path: string, input: Record<string, unknown>): { url: string; rest: Record<string, unknown> } {
  const rest = { ...input };
  const url = path.replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = rest[k];
    delete rest[k];
    return encodeURIComponent(String(v));
  });
  return { url, rest };
}

async function invoke(
  app: FastifyInstance,
  request: FastifyRequest,
  def: ActionDef,
  input: Record<string, unknown>,
): Promise<{ ok: true; output: unknown } | { ok: false; error: string }> {
  const { url, rest } = fill(def.http.path, input);
  const isRead = def.http.method === "GET";
  const pairs = Object.entries(rest)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]): [string, string] => [k, String(v)]);
  const query = isRead && pairs.length > 0 ? `?${new URLSearchParams(pairs)}` : "";
  const res = await app.inject({
    method: def.http.method,
    url: `${url}${query}`,
    headers: {
      cookie: request.headers.cookie ?? "",
      ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
      "x-financer-csrf": "1",
      ...(isRead || def.http.method === "DELETE" ? {} : { "content-type": "application/json" }),
    },
    ...(isRead || def.http.method === "DELETE" ? {} : { payload: JSON.stringify(rest) }),
  });
  let body: unknown = null;
  try {
    body = res.body ? JSON.parse(res.body) : null;
  } catch {
    body = res.body;
  }
  if (res.statusCode >= 400) {
    const msg =
      (body as { error?: { message?: string } } | null)?.error?.message ??
      `Request failed (${res.statusCode})`;
    return { ok: false, error: msg };
  }
  return { ok: true, output: body };
}

async function execute(
  app: FastifyInstance,
  request: FastifyRequest,
  def: ActionDef,
  runId: string,
  input: Record<string, unknown>,
): Promise<RunResult> {
  const { pool } = app;
  try {
    const r = await invoke(app, request, def, input);
    if (!r.ok) {
      await pool.query("UPDATE action_runs SET status='failed', error=$2, finished_at=now() WHERE id=$1", [
        runId,
        r.error,
      ]);
      return { status: "failed", runId, error: r.error };
    }
    // outputs of reads can be large; the log keeps a bounded copy
    const logged = JSON.stringify(r.output ?? null).length > 20000 ? { truncated: true } : r.output;
    await pool.query("UPDATE action_runs SET status='succeeded', output=$2, finished_at=now() WHERE id=$1", [
      runId,
      JSON.stringify(logged ?? null),
    ]);
    return { status: "succeeded", runId, output: r.output };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await pool.query("UPDATE action_runs SET status='failed', error=$2, finished_at=now() WHERE id=$1", [
      runId,
      message.slice(0, 500),
    ]);
    return { status: "failed", runId, error: message };
  }
}

export async function runAction(
  app: FastifyInstance,
  request: FastifyRequest,
  registry: ActionRegistry,
  name: string,
  rawInput: unknown,
  opts: { source: ActionSource; idempotencyKey?: string; conversationId?: string },
): Promise<RunResult> {
  const a = requireAuth(request);
  const def = registry.get(name);
  if (!def) throw notFound(`Unknown action: ${name}`);
  if (!def.roles.includes(a.role)) throw forbidden();
  const parsed = def.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw badRequest(
      parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "),
    );
  }
  const input = parsed.data as Record<string, unknown>;
  const { pool } = app;

  // idempotent replay: the same key returns the original outcome instead of acting twice
  if (opts.idempotencyKey) {
    const prior = await pool.query<{ id: string; status: string; output: unknown; error: string }>(
      "SELECT id, status, output, error FROM action_runs WHERE household_id = $1 AND idempotency_key = $2",
      [a.householdId, opts.idempotencyKey],
    );
    const p = prior.rows[0];
    if (p) {
      return {
        status: p.status as RunResult["status"],
        runId: p.id,
        output: p.output ?? undefined,
        error: p.error || undefined,
      };
    }
  }

  const needsConfirm = (opts.source === "agent" || opts.source === "voice") && def.riskClass !== "low";
  const insert = await pool.query<{ id: string }>(
    `INSERT INTO action_runs (household_id, user_id, action, source, risk_class, status, input, idempotency_key, conversation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [
      a.householdId,
      a.userId,
      def.name,
      opts.source,
      def.riskClass,
      needsConfirm ? "proposed" : "running",
      JSON.stringify(input),
      opts.idempotencyKey ?? null,
      opts.conversationId ?? null,
    ],
  );
  const runId = insert.rows[0]?.id as string;
  if (needsConfirm) {
    return {
      status: "proposed",
      runId,
      proposal: { action: def.name, description: def.description, riskClass: def.riskClass, input },
    };
  }
  return execute(app, request, def, runId, input);
}

/** The user said yes to a proposed action. Only the person who was asked can confirm it, once. */
export async function confirmRun(
  app: FastifyInstance,
  request: FastifyRequest,
  registry: ActionRegistry,
  runId: string,
): Promise<RunResult> {
  const a = requireAuth(request);
  const claimed = await app.pool.query<{ action: string; input: Record<string, unknown> }>(
    `UPDATE action_runs SET status = 'running'
      WHERE id = $1 AND household_id = $2 AND user_id = $3 AND status = 'proposed'
        AND (created_at > now() - interval '1 hour' OR (source = 'job' AND created_at > now() - interval '7 days'))
      RETURNING action, input`,
    [runId, a.householdId, a.userId],
  );
  const row = claimed.rows[0];
  if (!row) throw notFound("That proposal is no longer pending");
  const def = registry.get(row.action);
  if (!def?.roles.includes(a.role)) throw forbidden();
  return execute(app, request, def, runId, row.input);
}

export async function rejectRun(app: FastifyInstance, request: FastifyRequest, runId: string): Promise<void> {
  const a = requireAuth(request);
  const res = await app.pool.query(
    "UPDATE action_runs SET status='rejected', finished_at=now() WHERE id=$1 AND household_id=$2 AND user_id=$3 AND status='proposed'",
    [runId, a.householdId, a.userId],
  );
  if (!res.rowCount) throw notFound("That proposal is no longer pending");
}
