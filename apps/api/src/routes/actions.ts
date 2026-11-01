/**
 * The action catalogue, action execution, and the assistant. These are the machine-facing entry points:
 * the same surface a CLI, a voice front end or an external agent uses.
 */

import { todayIn } from "@financer/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { confirmRun, rejectRun, runAction } from "../actions/executor.js";
import type { ActionRegistry } from "../actions/registry.js";
import { runAgentTurn } from "../agent/agent.js";
import type { LlmClient } from "../agent/llm.js";
import head from "../agent/intent-head.json" with { type: "json" };
import type { AgentStep } from "../agent/agent.js";
import type { IntentModel } from "../agent/intent-model.js";
import { listExamples, saveExample } from "../agent/learned.js";
import { LocalIntentClient } from "../agent/local-intent.js";
import type { Lookups } from "../agent/runners.js";
import { requireAuth } from "../app.js";
import type { Embedder } from "../embeddings.js";
import { notFound } from "../errors.js";

const RunBody = z.object({
  input: z.record(z.unknown()).default({}),
  idempotencyKey: z.string().min(8).max(100).optional(),
});
const ChatBody = z.object({
  message: z.string().trim().min(1).max(2000),
  conversationId: z.string().uuid().optional(),
  /** What the person said they meant, from a tap on "did you mean": one of the model's intents. */
  forceIntent: z.string().min(2).max(60).optional(),
});

/**
 * The household's own lists for filling in details from a sentence. They are read through the registry as the agent, so the
 * same permissions and account visibility apply as for anything else the assistant does, and each is fetched once per request.
 */
function lookupsFor(app: FastifyInstance, request: FastifyRequest, registry: ActionRegistry): Lookups {
  const a = requireAuth(request);
  const once = <T>(fn: () => Promise<T>): (() => Promise<T>) => {
    let p: Promise<T> | null = null;
    return () => (p ??= fn());
  };
  const read = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const r = await runAction(app, request, registry, name, args, { source: "agent" });
    return r.status === "succeeded" ? ((r.output as Record<string, unknown> | undefined) ?? {}) : {};
  };
  type Row = { id: string; name: string; kind?: string; parentId?: string | null; archived?: boolean; status?: string; payee?: string; amountMinor?: string; postedOn?: string };
  const rows = (o: Record<string, unknown>, key: string) => (Array.isArray(o[key]) ? (o[key] as Row[]) : []);
  const categories = once(async () => rows(await read("category.list", {}), "categories").map((c) => ({ id: c.id, name: c.name, kind: c.kind ?? "expense", parentId: c.parentId ?? null })));
  const accounts = once(async () => rows(await read("account.list", {}), "accounts").filter((x) => !x.archived).map((x) => ({ id: x.id, name: x.name, kind: x.kind ?? "bank" })));
  const bills = once(async () => rows(await read("recurring.list", { status: "active" }), "series").map((s) => ({ id: s.id, name: s.name })));
  return {
    today: todayIn(a.settings.timezone),
    currency: a.currency,
    categories,
    accounts,
    bills,
    recentTransactions: async (limit) =>
      rows(await read("transaction.search", { limit }), "transactions").map((t) => ({ id: t.id, payee: t.payee ?? "", amountMinor: t.amountMinor ?? "0", postedOn: t.postedOn ?? "" })),
  };
}

export function actionRoutes(
  registry: ActionRegistry,
  llm: LlmClient | null,
  embedder: Embedder | null = null,
  intentModel: IntentModel | null | (() => IntentModel | null) = null,
) {
  return async function routes(app: FastifyInstance): Promise<void> {
    const { pool } = app;
    // built-in answers serve the common questions through the same pipeline; a language model is used only
    // when one is configured AND the household has agreed to what is sent to it
    const model = () => (typeof intentModel === "function" ? intentModel() : intentModel);
    const builtIn: LlmClient = new LocalIntentClient(model());
    // the built-in answers for one person: with the household's own lists to fill in details from
    const builtInFor = async (request: FastifyRequest, force?: string): Promise<LlmClient> => {
      const a = requireAuth(request);
      const learned = await listExamples(pool, app.cipher, a.householdId);
      return new LocalIntentClient(model(), lookupsFor(app, request, registry), { force, learned });
    };

    // ---- catalogue, filtered to what this user may do
    app.get("/actions", async (request) => {
      const a = requireAuth(request);
      return {
        actions: registry.list(a.role).map((d) => ({
          name: d.name,
          version: d.version,
          description: d.description,
          riskClass: d.riskClass,
          skillTags: d.skillTags,
          inputSchema: zodToJsonSchema(d.input, { $refStrategy: "none" }),
        })),
      };
    });

    app.post<{ Params: { name: string } }>("/actions/:name/run", async (request) => {
      requireAuth(request);
      const body = RunBody.parse(request.body ?? {});
      return runAction(app, request, registry, request.params.name, body.input, {
        source: "api",
        idempotencyKey: body.idempotencyKey,
      });
    });

    // ---- proposals made by an agent, waiting for a person
    app.get("/actions/pending", async (request) => {
      const a = requireAuth(request);
      const { rows } = await pool.query(
        `SELECT id AS "runId", action, risk_class AS "riskClass", input, created_at AS "createdAt"
           FROM action_runs
          WHERE household_id = $1 AND user_id = $2 AND status = 'proposed'
            AND (created_at > now() - interval '1 hour' OR (source = 'job' AND created_at > now() - interval '7 days'))
          ORDER BY created_at DESC LIMIT 50`,
        [a.householdId, a.userId],
      );
      return {
        pending: rows.map((r) => ({ ...r, description: registry.get(r.action)?.description ?? "" })),
      };
    });

    app.post<{ Params: { id: string } }>("/actions/runs/:id/confirm", async (request) => {
      requireAuth(request);
      return confirmRun(app, request, registry, z.string().uuid().parse(request.params.id));
    });

    app.post<{ Params: { id: string } }>("/actions/runs/:id/reject", async (request) => {
      requireAuth(request);
      await rejectRun(app, request, z.string().uuid().parse(request.params.id));
      return { ok: true };
    });

    app.get("/actions/history", async (request) => {
      const a = requireAuth(request);
      const { rows } = await pool.query(
        `SELECT id AS "runId", action, source, risk_class AS "riskClass", status, error, created_at AS "createdAt"
           FROM action_runs WHERE household_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [a.householdId],
      );
      return { runs: rows };
    });

    // ---- assistant
    app.get("/agent/status", async (request) => {
      const a = requireAuth(request);
      const usesModel = llm !== null && a.settings.assistantUsesModel;
      return {
        /** a model is set up on this install */
        configured: llm !== null,
        /** and this household has agreed to use it */
        enabled: usesModel,
        builtIn: !usesModel,
        model: usesModel ? (llm as LlmClient).model : builtIn.model,
      };
    });

    // one message in, one answer out; `onStep` hears each thing Warren does on the way
    const answer = async (request: FastifyRequest, onStep?: (step: AgentStep) => void) => {
      const a = requireAuth(request);
      const body = ChatBody.parse(request.body);
      const forced = body.forceIntent && (head.classes as string[]).includes(body.forceIntent) ? body.forceIntent : undefined;
      const answerer = llm !== null && a.settings.assistantUsesModel ? llm : await builtInFor(request, forced);
      const turn = await runAgentTurn(app, request, registry, answerer, body, embedder, onStep);
      // how the question was read, for the voice log
      const debug = answerer instanceof LocalIntentClient ? answerer.lastDecision : { path: "language model" };
      // the person said what they meant: Warren remembers that wording, here on this computer
      if (forced && forced !== "none") await saveExample(pool, app.cipher, { householdId: a.householdId, userId: a.userId, text: body.message, intent: forced });
      return { ...turn, debug };
    };

    app.post("/agent/messages", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request) => answer(request));

    // the same, but each step is sent as it happens (one JSON object per line), then the answer, so the screen shows the work live
    app.post("/agent/messages/stream", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
      requireAuth(request);
      ChatBody.parse(request.body); // a bad request is refused as usual, before anything is streamed
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" });
      const send = (o: unknown) => raw.write(`${JSON.stringify(o)}\n`);
      try {
        send({ type: "done", turn: await answer(request, (step) => send({ type: "step", ...step })) });
      } catch (err) {
        send({ type: "error", message: err instanceof Error ? err.message : "Something went wrong" });
      }
      raw.end();
    });

    // what Warren has learned from this household: visible, and the person can make it forget
    app.get("/agent/learned", async (request) => {
      const a = requireAuth(request);
      return { learned: await listExamples(pool, app.cipher, a.householdId) };
    });
    app.delete<{ Params: { id: string } }>("/agent/learned/:id", async (request) => {
      const a = requireAuth(request);
      await pool.query("DELETE FROM household_intent_examples WHERE id = $1 AND household_id = $2", [z.string().uuid().parse(request.params.id), a.householdId]);
      return { ok: true };
    });
    app.delete("/agent/learned", async (request) => {
      const a = requireAuth(request);
      await pool.query("DELETE FROM household_intent_examples WHERE household_id = $1", [a.householdId]);
      return { ok: true };
    });

    app.get("/agent/conversations", async (request) => {
      const a = requireAuth(request);
      const { rows } = await pool.query(
        `SELECT id, title, updated_at AS "updatedAt" FROM agent_conversations
          WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 20`,
        [a.userId],
      );
      return { conversations: rows };
    });

    app.get<{ Params: { id: string } }>("/agent/conversations/:id", async (request) => {
      const a = requireAuth(request);
      const id = z.string().uuid().parse(request.params.id);
      const conv = await pool.query("SELECT id, title FROM agent_conversations WHERE id=$1 AND user_id=$2", [
        id,
        a.userId,
      ]);
      if (!conv.rowCount) throw notFound("Conversation not found");
      const msgs = await pool.query(
        "SELECT role, content, created_at AS \"createdAt\" FROM agent_messages WHERE conversation_id=$1 AND role IN ('user','assistant') AND content <> '' ORDER BY created_at",
        [id],
      );
      return { conversation: conv.rows[0], messages: msgs.rows };
    });
  };
}
