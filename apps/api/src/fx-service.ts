/**
 * Exchange rates: lookup for conversion, and an optional refresh from a public rate source.
 *
 * Nothing leaves the machine unless FX_PROVIDER is switched on, and then the only thing sent is a
 * pair of currency codes (never an amount, an account or a name).
 */
import { parseRate, pickRate, type RateRow } from "@financer/core";
import type pg from "pg";
import type { JobHandler } from "./jobs.js";

export async function loadRates(
  db: Pick<pg.Pool, "query">,
  householdId: string,
  date: string,
  lookbackDays = 7,
): Promise<RateRow[]> {
  const { rows } = await db.query<{
    from_currency: string;
    to_currency: string;
    rate_date: string;
    rate: string;
  }>(
    `SELECT trim(from_currency) AS from_currency, trim(to_currency) AS to_currency,
            to_char(rate_date, 'YYYY-MM-DD') AS rate_date, rate::text AS rate
       FROM exchange_rates
      WHERE household_id = $1 AND rate_date <= $2::date AND rate_date >= $2::date - $3::int`,
    [householdId, date, lookbackDays],
  );
  const out: RateRow[] = [];
  for (const r of rows) {
    const rate = parseRate(r.rate);
    if (rate) out.push({ from: r.from_currency, to: r.to_currency, date: r.rate_date, rate });
  }
  return out;
}

export { pickRate };

interface FrankfurterReply {
  date?: string;
  rates?: Record<string, number>;
}

/** Job handler: fetch today's rate into the household's home currency for every other currency in use. */
export function fxRefreshHandler(opts: { enabled: boolean; fetchImpl?: typeof fetch }): JobHandler {
  const doFetch = opts.fetchImpl ?? fetch;
  return async (job, pool) => {
    if (!opts.enabled) throw new Error("Exchange rate updates are switched off (FX_PROVIDER=off)");
    const householdId = job.household_id;
    if (!householdId) throw new Error("fx.refresh needs a household");
    const home = await pool.query<{ currency: string }>(
      "SELECT trim(currency) AS currency FROM households WHERE id = $1",
      [householdId],
    );
    const base = home.rows[0]?.currency;
    if (!base) throw new Error("household not found");
    const used = await pool.query<{ currency: string }>(
      "SELECT DISTINCT trim(currency) AS currency FROM accounts WHERE household_id = $1 AND trim(currency) <> $2",
      [householdId, base],
    );
    let stored = 0;
    for (const { currency } of used.rows) {
      // one request per currency: "1 currency = X base"
      const url = `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(currency)}&symbols=${encodeURIComponent(base)}`;
      const res = await doFetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`rate source returned ${res.status} for ${currency}`);
      const body = (await res.json()) as FrankfurterReply;
      const value = body.rates?.[base];
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || !body.date) continue;
      await pool.query(
        `INSERT INTO exchange_rates (household_id, from_currency, to_currency, rate_date, rate, source)
         VALUES ($1,$2,$3,$4,$5,'frankfurter')
         ON CONFLICT (household_id, from_currency, to_currency, rate_date)
         DO UPDATE SET rate = EXCLUDED.rate, source = 'frankfurter' WHERE exchange_rates.source <> 'manual'`,
        [householdId, currency, base, body.date, value.toFixed(10)],
      );
      stored++;
    }
    return { stored };
  };
}
