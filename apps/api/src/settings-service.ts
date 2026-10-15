import { type HouseholdSettings, resolveSettings } from "@financer/core";
import type pg from "pg";

/** A household's settings with defaults filled in, for background jobs that have no signed-in person. */
export async function loadHouseholdSettings(
  db: Pick<pg.Pool, "query">,
  householdId: string,
): Promise<HouseholdSettings> {
  const { rows } = await db.query<{ settings: unknown }>(
    "SELECT settings FROM household_settings WHERE household_id = $1",
    [householdId],
  );
  return resolveSettings(rows[0]?.settings);
}
