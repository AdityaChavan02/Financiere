import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { installPack, packInstalled, totalBytes } from "./install.js";
import { PACKS, findPack } from "./packs.js";

type JobState = { state: "downloading" | "installed" | "failed"; file?: string; error?: string };

/** Model packs at setup: list what is installed, and install one only when the person says yes (option B). */
export function registerModelPacks(app: FastifyInstance, opts: { modelsDir: string; prefix?: string; fetchImpl?: typeof fetch; requireSignIn?: (request: FastifyRequest) => void }): void {
  const jobs = new Map<string, JobState>();
  const installBody = z.object({ pack: z.string().max(60), consent: z.literal(true) });

  app.register(
    async (r) => {
      // the app passes its own sign-in check: a download starts only for a signed-in person who said yes (E4.2)
      if (opts.requireSignIn) r.addHook("preHandler", async (request) => opts.requireSignIn?.(request));
      r.get("/packs", async () =>
        PACKS.map((p) => ({
          id: p.id,
          title: p.title,
          purpose: p.purpose,
          licence: p.licence,
          // where the files come from, so the consent screen can name it
          source: p.files?.[0] ? new URL(p.files[0].url).hostname : null,
          bytes: totalBytes(p),
          available: p.files !== null && Boolean(opts.modelsDir),
          unavailable: p.unavailable ?? (opts.modelsDir ? null : "This server has no folder set aside for model files."),
          installed: packInstalled(opts.modelsDir, p),
          job: jobs.get(p.id) ?? null,
        })),
      );

      r.post("/install", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
        const parsed = installBody.safeParse(request.body);
        // nothing is fetched without the person's explicit yes
        if (!parsed.success) return reply.code(400).send({ error: "say yes to download this pack (consent: true)" });
        const pack = findPack(parsed.data.pack);
        if (!pack) return reply.code(404).send({ error: "no such pack" });
        // without a folder to keep them in, files would land wherever the server happens to be running: refuse instead
        if (!opts.modelsDir) return reply.code(409).send({ error: "This server has no folder set aside for model files." });
        if (!pack.files) return reply.code(409).send({ error: pack.unavailable ?? "not available yet" });
        if (packInstalled(opts.modelsDir, pack)) return { state: "installed" };
        if (jobs.get(pack.id)?.state === "downloading") return reply.code(202).send({ state: "downloading" });

        jobs.set(pack.id, { state: "downloading" });
        installPack(opts.modelsDir, pack, opts.fetchImpl ?? fetch, (file) => jobs.set(pack.id, { state: "downloading", file }))
          .then(() => jobs.set(pack.id, { state: "installed" }))
          .catch((e: unknown) => jobs.set(pack.id, { state: "failed", error: e instanceof Error ? e.message : String(e) }));
        return reply.code(202).send({ state: "downloading" });
      });
    },
    { prefix: opts.prefix ?? "/api/models" },
  );
}
