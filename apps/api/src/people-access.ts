/**
 * Who may see a person's identity details and documents.
 *
 * Rule (owner-approved, enforced here and tested in test/people.test.ts):
 *   - an owner or admin of the household,
 *   - the person themselves (the people row linked to the viewer's login),
 *   - a parent of the person (the viewer's own people row is that person's father or mother).
 * Everyone else in the household sees the name and relationship only.
 */

import type { AuthContext } from "./app.js";
import type { Queryable } from "./db.js";

export interface PersonLinks {
  id: string;
  user_id: string | null;
  father_id: string | null;
  mother_id: string | null;
}

export function canSeeDetails(
  viewer: AuthContext,
  person: PersonLinks,
  viewerPersonId: string | null,
): boolean {
  if (viewer.role === "owner" || viewer.role === "admin") return true;
  if (person.user_id !== null && person.user_id === viewer.userId) return true;
  if (viewerPersonId !== null && (person.father_id === viewerPersonId || person.mother_id === viewerPersonId))
    return true;
  return false;
}

export async function viewerPersonId(db: Queryable, viewer: AuthContext): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM people WHERE household_id = $1 AND user_id = $2",
    [viewer.householdId, viewer.userId],
  );
  return rows[0]?.id ?? null;
}

/** ids of the people whose details this viewer may see (for filtering documents in one query). */
export async function visiblePersonIds(db: Queryable, viewer: AuthContext): Promise<string[] | "all"> {
  if (viewer.role === "owner" || viewer.role === "admin") return "all";
  const { rows } = await db.query<{ id: string }>(
    `WITH me AS (SELECT id FROM people WHERE household_id = $1 AND user_id = $2)
     SELECT p.id FROM people p
      WHERE p.household_id = $1
        AND (p.user_id = $2 OR p.father_id IN (SELECT id FROM me) OR p.mother_id IN (SELECT id FROM me))`,
    [viewer.householdId, viewer.userId],
  );
  return rows.map((r) => r.id);
}
