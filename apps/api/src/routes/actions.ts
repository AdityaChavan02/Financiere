/**
 * The action catalogue, action execution, and the assistant. These are the machine-facing entry points:
 * the same surface a CLI, a voice front end or an external agent uses.
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { confirmRun, rejectRun, runAction } from "../actions/executor.js";
import type { ActionRegistry } from "../actions/registry.js";
import { runAgentTurn } from "../agent/agent.js";
import type { LlmClient } from "../agent/llm.js";
import type { IntentModel } from "../agent/intent-model.js";
import { LocalIntentClient } from "../agent/local-intent.js";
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
});

export function actionRoutes(
  registry: ActionRegistry,
  llm: LlmClient | null,
  embedder: Embedder | null = null,
  intentModel: IntentModel | null = null,
) {
  return async function routes(app: FastifyInstance): Promise<void> {
    const { pool } = app;
    // built-in answers serve the common questions through the same pipeline; a language model is used only
    // when one is configured AND the household has agreed to what is sent to it
    const builtIn: LlmClient = new LocalIntentClient(intentModel);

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
          WHERE household_id = $1 AND user_id = $2 AND status = 'proposed' AND created_at > now() - interval '1 hour'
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

    app.post(
      "/agent/messages",
      { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
      async (request) => {
        const a = requireAuth(request);
        const body = ChatBody.parse(request.body);
        const answerer = llm !== null && a.settings.assistantUsesModel ? llm : builtIn;
        return runAgentTurn(app, request, registry, answerer, body, embedder);
      },
    );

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
