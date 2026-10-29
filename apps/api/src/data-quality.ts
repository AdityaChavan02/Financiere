/**
 * How far to trust the numbers right now: the three things that make a figure quietly wrong without anyone being
 * told. A later "is your data complete?" gate reads this one place.
 *
 *   uncategorisedShare   how much of the last 90 days is still unsorted (a share of the transactions, 0 to 1)
 *   uncountedForeign     lines in another currency with no exchange rate yet: left out of every total, never guessed
 *   lastTransactionDate  the newest transaction the person can see: if it is old, the books stop there
 */
import type pg from "pg";

export interface DataQuality {
  uncategorisedShare: number;
  uncategorisedCount: number;
  uncountedForeign: number;
  lastTransactionDate: string | null;
}

export async function dataQuality(
  pool: Pick<pg.Pool, "query">,
  who: { householdId: string; userId: string },
  today: string,
): Promise<DataQuality> {
  const visible =
    "($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))";
  const [sorted, foreign, last] = await Promise.all([
    pool.query<{ total: string; unsorted: string }>(
      `SELECT count(*)::text AS total, count(*) FILTER (WHERE category_id IS NULL)::text AS unsorted
         FROM transactions
        WHERE household_id = $1 AND ${visible} AND NOT is_transfer AND NOT excluded AND NOT is_split
          AND posted_on > $3::date - 90 AND posted_on <= $3::date`,
      [who.householdId, who.userId, today],
    ),
    pool.query<{ n: string }>(
      // only a line in an account whose currency differs from the household's can lack a rate, so the search starts
      // from those accounts (usually none) instead of pricing every line of the history
      `SELECT count(*)::text AS n FROM analytics_lines_all
        WHERE household_id = $1 AND home_minor IS NULL AND ${visible}
          AND account_id IN (SELECT a.id FROM accounts a JOIN households h ON h.id = a.household_id
                              WHERE a.household_id = $1 AND trim(a.currency) <> trim(h.currency))`,
      [who.householdId, who.userId],
    ),
    pool.query<{ last: string | null }>(
      `SELECT to_char(max(posted_on),'YYYY-MM-DD') AS last FROM transactions
        WHERE household_id = $1 AND ${visible}`,
      [who.householdId, who.userId],
    ),
  ]);
  const total = Number(sorted.rows[0]?.total ?? 0);
  const unsorted = Number(sorted.rows[0]?.unsorted ?? 0);
  return {
    uncategorisedShare: total === 0 ? 0 : unsorted / total,
    uncategorisedCount: unsorted,
    uncountedForeign: Number(foreign.rows[0]?.n ?? 0),
    lastTransactionDate: last.rows[0]?.last ?? null,
  };
}
