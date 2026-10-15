/**
 * Household settings: the time zone, fiscal year and thresholds the rest of the app reads. Anyone in the
 * household can see them; the owner and admins change them. A reset puts a value back to its default.
 */
import { isTimeZone, resolveSettings, SETTINGS_DEFAULTS, SettingsPatchSchema } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireRole } from "../app.js";
import { audit } from "../audit.js";
import { badRequest } from "../errors.js";

const Body = z.object({
  set: SettingsPatchSchema.default({}),
  /** setting names to put back to their defaults */
  reset: z.array(z.string().max(60)).max(40).default([]),
});

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  async function stored(householdId: string): Promise<Record<string, unknown>> {
    const { rows } = await pool.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM household_settings WHERE household_id = $1",
      [householdId],
    );
    return rows[0]?.settings ?? {};
  }

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const raw = await stored(a.householdId);
    return {
      settings: resolveSettings(raw),
      defaults: SETTINGS_DEFAULTS,
      /** the names a household has changed from the default */
      changed: Object.keys(raw).filter((k) => k in SETTINGS_DEFAULTS),
    };
  });

  app.patch("/", async (request) => {
    const a = requireRole(request, "owner", "admin");
    const body = Body.parse(request.body);
    if (body.set.timezone !== undefined && !isTimeZone(body.set.timezone)) {
      throw badRequest("That is not a time zone name (for example Asia/Kolkata)");
    }
    const unknown = body.reset.filter((k) => !(k in SETTINGS_DEFAULTS));
    if (unknown.length > 0) throw badRequest(`Unknown setting: ${unknown[0]}`);
    const current = await stored(a.householdId);
    const next: Record<string, unknown> = { ...current, ...body.set };
    for (const k of body.reset) delete next[k];
    await pool.query(
      `INSERT INTO household_settings (household_id, settings, updated_by) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (household_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now(), updated_by = $3`,
      [a.householdId, JSON.stringify(next), a.userId],
    );
    await audit(pool, request, "settings.update", "household", a.householdId, {
      set: Object.keys(body.set),
      reset: body.reset,
    });
    return { settings: resolveSettings(next) };
  });
}
