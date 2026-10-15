/** Exchange rates: view, set by hand, and ask for a refresh from the optional rate source. */
import { CurrencyCode, IsoDateString, parseRate, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";
import { enqueue } from "../jobs.js";

const RateInput = z.object({
  from: CurrencyCode,
  to: CurrencyCode,
  date: IsoDateString,
  /** Units of `to` per one unit of `from`, as text so no float ever touches it. */
  rate: z.string().trim(),
});

export async function fxRoutes(app: FastifyInstance): Promise<void> {
  const { pool, config } = app;

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const [latest, used] = await Promise.all([
      pool.query(
        `SELECT DISTINCT ON (from_currency, to_currency) id, trim(from_currency) AS "from", trim(to_currency) AS "to",
                to_char(rate_date,'YYYY-MM-DD') AS date, rate::text AS rate, source
           FROM exchange_rates WHERE household_id = $1
          ORDER BY from_currency, to_currency, rate_date DESC`,
        [a.householdId],
      ),
      pool.query<{ currency: string; n: string }>(
        `SELECT trim(currency) AS currency, count(*)::text AS n FROM accounts
          WHERE household_id = $1 AND NOT archived GROUP BY 1`,
        [a.householdId],
      ),
    ]);
    const have = new Set(latest.rows.flatMap((r) => [`${r.from}>${r.to}`, `${r.to}>${r.from}`]));
    return {
      baseCurrency: a.currency,
      provider: config.FX_PROVIDER,
      rates: latest.rows,
      // currencies in use that have no rate to the home currency yet: the UI asks for these
      missing: used.rows
        .filter((r) => r.currency !== a.currency && !have.has(`${r.currency}>${a.currency}`))
        .map((r) => r.currency),
    };
  });

  app.put("/", async (request) => {
    const a = requireWriter(request);
    const input = RateInput.parse(request.body);
    if (input.from === input.to) throw badRequest("Choose two different currencies");
    const scaled = parseRate(input.rate);
    if (scaled === null) throw badRequest("Enter a positive rate, such as 83.25");
    await pool.query(
      `INSERT INTO exchange_rates (household_id, from_currency, to_currency, rate_date, rate, source)
       VALUES ($1,$2,$3,$4,$5,'manual')
       ON CONFLICT (household_id, from_currency, to_currency, rate_date)
       DO UPDATE SET rate = EXCLUDED.rate, source = 'manual'`,
      [a.householdId, input.from, input.to, input.date, input.rate],
    );
    await audit(pool, request, "fx.set", "exchange_rate", "", {
      pair: `${input.from}/${input.to}`,
      date: input.date,
    });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const res = await pool.query("DELETE FROM exchange_rates WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!res.rowCount) throw notFound("Rate not found");
    return { ok: true };
  });

  app.post("/refresh", async (request) => {
    const a = requireWriter(request);
    if (config.FX_PROVIDER === "off") {
      throw badRequest(
        "Automatic rate updates are off. Enter rates by hand, or set FX_PROVIDER=frankfurter.",
      );
    }
    const jobId = await enqueue(
      pool,
      "fx.refresh",
      {},
      { householdId: a.householdId, dedupeKey: a.householdId },
    );
    return { queued: jobId !== null };
  });
}
