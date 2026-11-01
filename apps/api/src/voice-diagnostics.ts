/**
 * The voice log: what the pill and Warren did, one line per event, in a file in this computer's own data folder
 * (`<STORAGE_DIR>/logs/voice-debug.jsonl`), so a mistake can be found afterwards. It exists to fix errors, so it keeps the words
 * that were heard and said; it is written only while the household's "voice log" switch is on, long digit runs (account numbers,
 * card numbers) are masked before anything is written, it holds the last few megabytes only, and it is kept for each person: a
 * person reads, downloads and clears their own and nobody else's, whoever else is in the household. Nothing in it leaves this computer.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "./app.js";

const MAX_BYTES = 2 * 1024 * 1024;

/** Digit runs of six or more become "#", and an email address becomes "(email)": a log must not become a list of account numbers. */
export function maskForLog(text: string): string {
  return text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "(email)").replace(/\d[\d\s-]{4,}\d/g, "#").slice(0, 600);
}

function maskDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return maskForLog(value);
  if (depth > 3 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((x) => maskDeep(x, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 30).map(([k, v]) => [k, maskDeep(v, depth + 1)]));
}

const Body = z.object({
  session: z.string().max(20),
  events: z
    .array(z.object({ t: z.number().int(), ev: z.string().max(60) }).passthrough())
    .max(100),
});

export function registerVoiceDiagnostics(app: FastifyInstance, opts: { storageDir: string; prefix?: string }): void {
  const dir = join(opts.storageDir, "logs");
  // one file for each person: what one person said is not for the others in the household, nor for another household
  const fileOf = (userId: string) => join(dir, `voice-${z.string().uuid().parse(userId)}.jsonl`);

  app.register(
    async (r) => {
      r.post("/voice", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (request, reply) => {
        const a = requireAuth(request);
        const file = fileOf(a.userId);
        if (a.settings.voiceDiagnostics === false) return reply.code(204).send();
        const body = Body.parse(request.body);
        mkdirSync(dir, { recursive: true });
        if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`);
        const who = a.userId.slice(0, 8);
        const lines = body.events.map((e) => JSON.stringify({ at: new Date(e.t).toISOString(), user: who, session: body.session, ...(maskDeep(e) as object) }));
        appendFileSync(file, `${lines.join("\n")}\n`);
        return reply.code(204).send();
      });

      r.get("/voice", async (request) => {
        const file = fileOf(requireAuth(request).userId);
        const text = existsSync(file) ? readFileSync(file, "utf8") : "";
        const limit = Math.min(Number((request.query as { limit?: string }).limit ?? 300) || 300, 2000);
        return { lines: text.split("\n").filter(Boolean).slice(-limit).map((l) => JSON.parse(l) as unknown) };
      });

      r.get("/voice/download", async (request, reply) => {
        const file = fileOf(requireAuth(request).userId);
        const text = existsSync(file) ? readFileSync(file, "utf8") : "";
        return reply
          .header("content-type", "text/plain; charset=utf-8")
          .header("content-disposition", 'attachment; filename="voice-log.jsonl"')
          .header("cache-control", "no-store")
          .send(text);
      });

      r.delete("/voice", async (request, reply) => {
        const file = fileOf(requireAuth(request).userId);
        rmSync(file, { force: true });
        rmSync(`${file}.1`, { force: true });
        return reply.code(204).send();
      });
    },
    { prefix: opts.prefix ?? "/api/diagnostics" },
  );
}
