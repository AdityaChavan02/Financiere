import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest } from "../errors.js";
import { merchantFingerprint } from "../merchant-hints.js";

const Setup = z.object({
  banks: z.array(z.string().trim().min(1).max(80)).max(25).default([]),
  bankAccounts: z.record(z.string().max(80), z.array(z.string().max(40)).max(10)).default({}),
  trackedAreas: z
    .array(z.enum(["spending", "goals", "holdings", "property", "loans", "policies"]))
    .max(6)
    .default([]),
  goal: z.string().max(100).default(""),
  tone: z.enum(["gentle", "balanced", "direct"]).default("balanced"),
  frequentCategories: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(60)
        .refine((name) => /[\p{L}\p{N}]/u.test(name), "Choose a named category"),
    )
    .max(30)
    .default([]),
  categoryExamples: z
    .array(
      z.object({
        merchant: z.string().trim().min(3).max(200),
        category: z
          .string()
          .trim()
          .min(2)
          .max(60)
          .refine((name) => /[\p{L}\p{N}]/u.test(name), "Choose a named category"),
      }),
    )
    .max(10)
    .default([]),
});

const Patch = z.object({
  // the screen language this person chose (a code such as hi or mr), so it follows them to another device
  language: z.string().regex(/^[a-z]{2,3}$/).optional(),
  assistantName: z.string().trim().min(1).max(40).optional(),
  assistantPersonality: z.string().trim().max(500).optional(),
  assistantTone: z.enum(["gentle", "balanced", "direct"]).optional(),
  setup: Setup.optional(),
});

export async function userPreferenceRoutes(app: FastifyInstance): Promise<void> {
  app.get("/", async (request) => {
    const a = requireAuth(request);
    const { rows } = await app.pool.query<{ preferences: Record<string, unknown> }>(
      "SELECT value AS preferences FROM user_preferences WHERE user_id = $1 AND key = 'assistant_and_onboarding'",
      [a.userId],
    );
    return {
      preferences: {
        assistantName: "Warren",
        assistantPersonality: "",
        assistantTone: "balanced",
        language: null,
        setup: null,
        ...rows[0]?.preferences,
      },
    };
  });

  app.patch("/", async (request) => {
    const a = requireAuth(request);
    const patch = Patch.parse(request.body);
    const saved = await withTransaction(app.pool, async (client) => {
      const safePatch = patch.setup ? { ...patch, setup: { ...patch.setup, categoryExamples: [] } } : patch;
      const { rows } = await client.query<{ preferences: Record<string, unknown> }>(
        `INSERT INTO user_preferences (user_id, key, value) VALUES ($1, 'assistant_and_onboarding', $2::jsonb)
         ON CONFLICT (user_id, key) DO UPDATE
           SET value = user_preferences.value || EXCLUDED.value, updated_at = now()
         RETURNING value AS preferences`,
        [a.userId, JSON.stringify(safePatch)],
      );
      if (patch.setup) {
        for (const example of patch.setup.categoryExamples) {
          const category = await client.query<{ id: string }>(
            "SELECT id FROM categories WHERE household_id = $1 AND lower(name) = lower($2) LIMIT 1",
            [a.householdId, example.category],
          );
          if (!category.rows[0])
            throw badRequest(`The category “${example.category}” is not available in this household`);
          const fingerprint = merchantFingerprint(example.merchant, app.config.FIELD_ENCRYPTION_KEY ?? "");
          if (fingerprint) {
            await client.query(
              `INSERT INTO user_category_hints (user_id, household_id, descriptor_hash, category_id)
               VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, descriptor_hash)
               DO UPDATE SET category_id = EXCLUDED.category_id, updated_at = now()`,
              [a.userId, a.householdId, fingerprint, category.rows[0].id],
            );
          }
        }
      }
      return rows[0]?.preferences;
    });
    await audit(app.pool, request, "user_preferences.update", "user", a.userId, {
      changed: Object.keys(patch),
    });
    return { preferences: saved };
  });
}
