/**
 * Investments: the securities a household holds, their prices and splits, trades on investment
 * accounts, and the portfolio views built from them. All quantities and prices are exact decimals.
 */
import {
  CAPITAL_GAINS_RULES,
  CurrencyCode,
  estimateCapitalGains,
  firstNegativePosition,
  formatDecimal,
  gainByTerm,
  IsoDateString,
  isLongTerm,
  isValidIsin,
  parseDecimal,
  saleLots,
  todayIn,
  Uuid,
  valueMinor,
  xirr,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, conflict, notFound } from "../errors.js";
import {
  loadPortfolio,
  loadSplits,
  loadTrades,
  refreshAccountsHolding,
  refreshHoldings,
} from "../investments-service.js";

const ASSET_CLASSES = [
  "equity",
  "fixed_income",
  "commodity",
  "real_estate",
  "alternative_investment",
  "liquidity",
] as const;
const SUB_CLASSES = [
  "stock",
  "etf",
  "mutual_fund",
  "bond",
  "cash",
  "precious_metal",
  "commodity",
  "cryptocurrency",
  "real_estate",
  "private_equity",
  "collectible",
  "loan",
] as const;

const Decimal = z
  .string()
  .trim()
  .refine((s) => parseDecimal(s) !== null, "Use a number with at most 8 decimals, like 12.5");

const SecurityInput = z.object({
  ticker: z.string().trim().min(1).max(30),
  name: z.string().trim().max(100).default(""),
  currency: CurrencyCode.optional(),
  assetClass: z.enum(ASSET_CLASSES).default("equity"),
  subClass: z.enum(SUB_CLASSES).default("stock"),
  exchange: z.string().trim().max(20).default(""),
  isin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]{2}[A-Z0-9]{9}[0-9])?$/, "An ISIN is 12 characters")
    .refine(
      (s) => s === "" || isValidIsin(s),
      "That ISIN does not pass its check digit. Check it for a typing mistake",
    )
    .default(""),
});

const TradeInput = z.object({
  securityId: Uuid,
  date: IsoDateString,
  side: z.enum(["buy", "sell"]),
  qty: Decimal,
  price: Decimal,
  feeMinor: z
    .string()
    .regex(/^\d{1,15}$/)
    .default("0"),
  /** false when units moved in or out without cash (a transfer of shares between your own accounts) */
  settlesCash: z.boolean().default(true),
  activity: z.string().trim().max(30).default(""),
  notes: z.string().trim().max(500).default(""),
});

export async function investmentRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;
  const today = (who: { settings: { timezone: string } }) => todayIn(who.settings.timezone);

  // ================================================================ securities
  const secRoutes = async (sec: FastifyInstance) => {
    sec.get("/", async (request) => {
      const a = requireAuth(request);
      const { rows } = await pool.query(
        `SELECT s.id, s.ticker, s.name, trim(s.currency) AS currency, s.asset_class AS "assetClass", s.sub_class AS "subClass",
                s.exchange, s.isin, s.archived,
                (SELECT p.price::text FROM security_prices p WHERE p.security_id = s.id ORDER BY p.price_date DESC LIMIT 1) AS "latestPrice",
                (SELECT to_char(p.price_date,'YYYY-MM-DD') FROM security_prices p WHERE p.security_id = s.id ORDER BY p.price_date DESC LIMIT 1) AS "latestPriceDate",
                (SELECT count(*)::int FROM trades t WHERE t.security_id = s.id) AS "tradeCount"
           FROM securities s WHERE s.household_id = $1 ORDER BY s.archived, lower(s.ticker)`,
        [a.householdId],
      );
      return { securities: rows };
    });

    sec.post("/", async (request, reply) => {
      const a = requireWriter(request);
      const i = SecurityInput.parse(request.body);
      if (i.isin) {
        const dup = await pool.query<{ ticker: string }>(
          "SELECT ticker FROM securities WHERE household_id = $1 AND isin = $2 LIMIT 1",
          [a.householdId, i.isin],
        );
        if (dup.rowCount) throw conflict(`That ISIN is already ${dup.rows[0]?.ticker}`);
      }
      try {
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO securities (household_id, ticker, name, currency, asset_class, sub_class, exchange, isin)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [
            a.householdId,
            i.ticker,
            i.name,
            i.currency ?? a.currency,
            i.assetClass,
            i.subClass,
            i.exchange,
            i.isin,
          ],
        );
        const id = rows[0]?.id as string;
        await audit(pool, request, "security.create", "security", id);
        return reply.status(201).send({ id });
      } catch (err) {
        if ((err as { code?: string }).code === "23505") throw conflict("You already have that security");
        throw err;
      }
    });

    sec.patch<{ Params: { id: string } }>("/:id", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const i = SecurityInput.partial().extend({ archived: z.boolean().optional() }).parse(request.body);
      if (i.isin) {
        const dup = await pool.query<{ ticker: string }>(
          "SELECT ticker FROM securities WHERE household_id = $1 AND isin = $2 AND id <> $3 LIMIT 1",
          [a.householdId, i.isin, id],
        );
        if (dup.rowCount) throw conflict(`That ISIN is already ${dup.rows[0]?.ticker}`);
      }
      const used = await pool.query("SELECT 1 FROM trades WHERE security_id = $1 LIMIT 1", [id]);
      if (i.currency !== undefined && used.rowCount)
        throw conflict("The currency cannot change once there are trades");
      const res = await pool.query(
        `UPDATE securities SET ticker = COALESCE($3, ticker), name = COALESCE($4, name), currency = COALESCE($5, currency),
                asset_class = COALESCE($6, asset_class), sub_class = COALESCE($7, sub_class),
                exchange = COALESCE($8, exchange), isin = COALESCE($9, isin), archived = COALESCE($10, archived)
          WHERE id = $1 AND household_id = $2`,
        [
          id,
          a.householdId,
          i.ticker ?? null,
          i.name ?? null,
          i.currency ?? null,
          i.assetClass ?? null,
          i.subClass ?? null,
          i.exchange ?? null,
          i.isin ?? null,
          i.archived ?? null,
        ],
      );
      if (!res.rowCount) throw notFound("Security not found");
      return { ok: true };
    });

    sec.delete<{ Params: { id: string } }>("/:id", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const used = await pool.query("SELECT 1 FROM trades WHERE security_id = $1 LIMIT 1", [id]);
      if (used.rowCount) throw conflict("This security has trades. Archive it instead.");
      const res = await pool.query("DELETE FROM securities WHERE id = $1 AND household_id = $2", [
        id,
        a.householdId,
      ]);
      if (!res.rowCount) throw notFound("Security not found");
      return { ok: true };
    });

    // ---- prices
    sec.get<{ Params: { id: string } }>("/:id/prices", async (request) => {
      const a = requireAuth(request);
      const id = Uuid.parse(request.params.id);
      const own = await pool.query("SELECT 1 FROM securities WHERE id = $1 AND household_id = $2", [
        id,
        a.householdId,
      ]);
      if (!own.rowCount) throw notFound("Security not found");
      const { rows } = await pool.query(
        `SELECT to_char(price_date,'YYYY-MM-DD') AS date, price::text AS price, source
           FROM security_prices WHERE security_id = $1 ORDER BY price_date DESC LIMIT 400`,
        [id],
      );
      return { prices: rows };
    });

    /** One or many dated prices (a pasted history). Later entries for a date replace earlier ones. */
    sec.post<{ Params: { id: string } }>("/:id/prices", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const body = z
        .object({
          prices: z
            .array(z.object({ date: IsoDateString, price: Decimal }))
            .min(1)
            .max(5000),
        })
        .parse(request.body);
      const own = await pool.query("SELECT 1 FROM securities WHERE id = $1 AND household_id = $2", [
        id,
        a.householdId,
      ]);
      if (!own.rowCount) throw notFound("Security not found");
      for (const p of body.prices)
        if ((parseDecimal(p.price) ?? 0n) <= 0n) throw badRequest("A price must be above zero");
      await pool.query(
        `INSERT INTO security_prices (security_id, price_date, price, source)
         SELECT $1, d, p::numeric, $4 FROM unnest($2::date[], $3::text[]) AS t(d, p)
         ON CONFLICT (security_id, price_date) DO UPDATE SET price = EXCLUDED.price, source = EXCLUDED.source`,
        [
          id,
          body.prices.map((p) => p.date),
          body.prices.map((p) => p.price),
          body.prices.length > 1 ? "import" : "manual",
        ],
      );
      await refreshAccountsHolding(pool, a.householdId, id, today(a));
      await audit(pool, request, "security.prices", "security", id, { count: body.prices.length });
      return { ok: true, stored: body.prices.length };
    });

    sec.delete<{ Params: { id: string; date: string } }>("/:id/prices/:date", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const date = IsoDateString.parse(request.params.date);
      const res = await pool.query(
        `DELETE FROM security_prices p USING securities s
          WHERE p.security_id = s.id AND s.household_id = $1 AND p.security_id = $2 AND p.price_date = $3`,
        [a.householdId, id, date],
      );
      if (!res.rowCount) throw notFound("Price not found");
      await refreshAccountsHolding(pool, a.householdId, id, today(a));
      return { ok: true };
    });

    // ---- splits
    sec.get<{ Params: { id: string } }>("/:id/splits", async (request) => {
      const a = requireAuth(request);
      const id = Uuid.parse(request.params.id);
      const { rows } = await pool.query(
        `SELECT p.id, to_char(p.split_date,'YYYY-MM-DD') AS date, p.num, p.den
           FROM security_splits p JOIN securities s ON s.id = p.security_id
          WHERE s.household_id = $1 AND p.security_id = $2 ORDER BY p.split_date`,
        [a.householdId, id],
      );
      return { splits: rows };
    });

    sec.post<{ Params: { id: string } }>("/:id/splits", async (request, reply) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const body = z
        .object({
          date: IsoDateString,
          num: z.number().int().min(1).max(10000),
          den: z.number().int().min(1).max(10000),
        })
        .parse(request.body);
      if (body.num === body.den) throw badRequest("That is not a split");
      const own = await pool.query("SELECT 1 FROM securities WHERE id = $1 AND household_id = $2", [
        id,
        a.householdId,
      ]);
      if (!own.rowCount) throw notFound("Security not found");
      try {
        await withTransaction(pool, async (db) => {
          await db.query(
            "INSERT INTO security_splits (security_id, split_date, num, den) VALUES ($1,$2,$3,$4)",
            [id, body.date, body.num, body.den],
          );
          // a split must not make an existing sale impossible
          const accts = await db.query<{ account_id: string }>(
            "SELECT DISTINCT account_id FROM trades WHERE security_id = $1",
            [id],
          );
          const splits = await loadSplits(db, a.householdId);
          for (const r of accts.rows) {
            const trades = await loadTrades(db, a.householdId, r.account_id);
            const bad = firstNegativePosition(trades, splits);
            if (bad) throw conflict(`That split would leave a holding below zero on ${bad.date}`);
          }
        });
      } catch (err) {
        if ((err as { code?: string }).code === "23505")
          throw conflict("There is already a split on that date");
        throw err;
      }
      await refreshAccountsHolding(pool, a.householdId, id, today(a));
      await audit(pool, request, "security.split", "security", id);
      return reply.status(201).send({ ok: true });
    });

    sec.delete<{ Params: { id: string; splitId: string } }>("/:id/splits/:splitId", async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const splitId = Uuid.parse(request.params.splitId);
      const res = await pool.query(
        `DELETE FROM security_splits p USING securities s
          WHERE p.security_id = s.id AND s.household_id = $1 AND p.id = $2 AND p.security_id = $3`,
        [a.householdId, splitId, id],
      );
      if (!res.rowCount) throw notFound("Split not found");
      await refreshAccountsHolding(pool, a.householdId, id, today(a));
      return { ok: true };
    });
  };
  await app.register(secRoutes, { prefix: "/api/securities" });

  // ================================================================ trades
  async function accountFor(householdId: string, viewerId: string, id: string, edit = false) {
    const { rows } = await pool.query<{ id: string; kind: string; currency: string }>(
      `SELECT id, kind, trim(currency) AS currency FROM accounts
        WHERE id = $1 AND household_id = $2 AND ${edit ? "acct_editable" : "acct_visible"}(id, $3)`,
      [id, householdId, viewerId],
    );
    const a = rows[0];
    if (!a) throw notFound("Account not found");
    if (a.kind !== "investment" && a.kind !== "crypto")
      throw badRequest("Trades belong to investment or crypto accounts");
    return a;
  }

  function cashFor(
    side: "buy" | "sell",
    qty: bigint,
    price: bigint,
    fee: bigint,
    currency: string,
  ): { signedQty: bigint; cash: bigint } {
    const gross = valueMinor(qty, price, currency);
    return side === "buy" ? { signedQty: qty, cash: -(gross + fee) } : { signedQty: -qty, cash: gross - fee };
  }

  /** After a change, the account must never hold a negative number of units on any day. */
  async function assertNoNegative(
    db: Pick<import("pg").Pool, "query">,
    householdId: string,
    accountId: string,
  ) {
    const [trades, splits] = await Promise.all([
      loadTrades(db, householdId, accountId),
      loadSplits(db, householdId),
    ]);
    const bad = firstNegativePosition(trades, splits);
    if (bad)
      throw conflict(
        `That would leave you holding a negative amount on ${bad.date}: a sale needs units bought before it`,
      );
  }

  app.get<{ Params: { id: string } }>("/api/accounts/:id/trades", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    await accountFor(a.householdId, a.userId, id);
    const { rows } = await pool.query(
      `SELECT t.id, t.security_id AS "securityId", s.ticker, s.name, to_char(t.trade_date,'YYYY-MM-DD') AS date,
              t.qty::text AS qty, t.price::text AS price, t.fee_minor::text AS "feeMinor", t.cash_minor::text AS "cashMinor",
              t.settles_cash AS "settlesCash", t.activity, t.notes
         FROM trades t JOIN securities s ON s.id = t.security_id
        WHERE t.account_id = $1 AND t.household_id = $2 ORDER BY t.trade_date DESC, t.created_at DESC LIMIT 500`,
      [id, a.householdId],
    );
    return { trades: rows };
  });

  async function loadSecurity(householdId: string, id: string) {
    const { rows } = await pool.query<{ id: string; currency: string; ticker: string; archived: boolean }>(
      "SELECT id, trim(currency) AS currency, ticker, archived FROM securities WHERE id = $1 AND household_id = $2",
      [id, householdId],
    );
    const s = rows[0];
    if (!s) throw badRequest("That security does not exist");
    return s;
  }

  app.post<{ Params: { id: string } }>("/api/accounts/:id/trades", async (request, reply) => {
    const a = requireWriter(request);
    const accountId = Uuid.parse(request.params.id);
    const input = TradeInput.parse(request.body);
    const acct = await accountFor(a.householdId, a.userId, accountId, true);
    const sec = await loadSecurity(a.householdId, input.securityId);
    if (sec.currency !== acct.currency)
      throw badRequest(`${sec.ticker} is priced in ${sec.currency} but this account is in ${acct.currency}`);
    const qty = parseDecimal(input.qty) as bigint;
    const price = parseDecimal(input.price) as bigint;
    if (qty <= 0n) throw badRequest("Quantity must be above zero");
    const { signedQty, cash } = cashFor(input.side, qty, price, BigInt(input.feeMinor), acct.currency);

    const id = await withTransaction(pool, async (db) => {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO trades (household_id, account_id, security_id, trade_date, qty, price, fee_minor, cash_minor,
                             settles_cash, activity, notes, created_by)
         VALUES ($1,$2,$3,$4,$5::numeric,$6::numeric,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [
          a.householdId,
          accountId,
          input.securityId,
          input.date,
          formatDecimal(signedQty),
          formatDecimal(price),
          input.feeMinor,
          cash.toString(),
          input.settlesCash,
          input.activity || (input.side === "buy" ? "Buy" : "Sell"),
          input.notes,
          a.userId,
        ],
      );
      await assertNoNegative(db, a.householdId, accountId);
      // the price actually paid is a price point for that day, unless one is already recorded
      if (price > 0n) {
        await db.query(
          `INSERT INTO security_prices (security_id, price_date, price, source) VALUES ($1,$2,$3::numeric,'manual')
           ON CONFLICT (security_id, price_date) DO NOTHING`,
          [input.securityId, input.date, formatDecimal(price)],
        );
      }
      return ins.rows[0]?.id as string;
    });
    await refreshHoldings(pool, a.householdId, accountId, today(a));
    await audit(pool, request, "trade.create", "trade", id);
    return reply.status(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/api/trades/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const input = TradeInput.omit({ securityId: true }).partial().parse(request.body);
    const cur = await pool.query<{
      account_id: string;
      security_id: string;
      qty: string;
      price: string;
      fee_minor: string;
      trade_date: string;
      cur: string;
    }>(
      `SELECT t.account_id, t.security_id, t.qty::text, t.price::text, t.fee_minor::text,
              to_char(t.trade_date,'YYYY-MM-DD') AS trade_date, trim(a.currency) AS cur
         FROM trades t JOIN accounts a ON a.id = t.account_id
        WHERE t.id = $1 AND t.household_id = $2 AND acct_editable(t.account_id, $3)`,
      [id, a.householdId, a.userId],
    );
    const c = cur.rows[0];
    if (!c) throw notFound("Trade not found");
    const curQty = parseDecimal(c.qty, { allowNegative: true }) as bigint;
    const side = input.side ?? (curQty > 0n ? "buy" : "sell");
    const qty = input.qty ? (parseDecimal(input.qty) as bigint) : curQty < 0n ? -curQty : curQty;
    const price = input.price ? (parseDecimal(input.price) as bigint) : (parseDecimal(c.price) as bigint);
    const fee = BigInt(input.feeMinor ?? c.fee_minor);
    if (qty <= 0n) throw badRequest("Quantity must be above zero");
    const { signedQty, cash } = cashFor(side, qty, price, fee, c.cur);
    await withTransaction(pool, async (db) => {
      await db.query(
        `UPDATE trades SET trade_date = $2, qty = $3::numeric, price = $4::numeric, fee_minor = $5, cash_minor = $6,
                settles_cash = COALESCE($7, settles_cash), activity = COALESCE($8, activity), notes = COALESCE($9, notes)
          WHERE id = $1`,
        [
          id,
          input.date ?? c.trade_date,
          formatDecimal(signedQty),
          formatDecimal(price),
          fee.toString(),
          cash.toString(),
          input.settlesCash ?? null,
          input.activity ?? null,
          input.notes ?? null,
        ],
      );
      await assertNoNegative(db, a.householdId, c.account_id);
    });
    await refreshHoldings(pool, a.householdId, c.account_id, today(a));
    await audit(pool, request, "trade.update", "trade", id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/trades/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const acc = await pool.query<{ account_id: string }>(
      "SELECT account_id FROM trades WHERE id = $1 AND household_id = $2 AND acct_editable(account_id, $3)",
      [id, a.householdId, a.userId],
    );
    const accountId = acc.rows[0]?.account_id;
    if (!accountId) throw notFound("Trade not found");
    await withTransaction(pool, async (db) => {
      await db.query("DELETE FROM trades WHERE id = $1", [id]);
      await assertNoNegative(db, a.householdId, accountId);
    });
    await refreshHoldings(pool, a.householdId, accountId, today(a));
    await audit(pool, request, "trade.delete", "trade", id);
    return { ok: true };
  });

  // ================================================================ portfolio
  const fyStart = (d: string) => {
    const y = Number(d.slice(0, 4));
    const m = Number(d.slice(5, 7));
    return `${m >= 4 ? y : y - 1}-04-01`;
  };

  app.get("/api/investments", async (request) => {
    const a = requireAuth(request);
    const t = today(a);
    const pf = await loadPortfolio(pool, a.householdId, t, a.userId);
    const fy = fyStart(t);
    const mine = pf.filter((p) => p.account.currency === a.currency);

    const accounts = pf.map((p) => ({
      id: p.account.id,
      name: p.account.name,
      currency: p.account.currency,
      cashMinor: p.cashMinor.toString(),
      holdingsValueMinor: p.holdingsValueMinor.toString(),
      costMinor: p.costMinor.toString(),
      unrealisedMinor: (p.holdingsValueMinor - p.costMinor).toString(),
      totalMinor: (p.cashMinor + p.holdingsValueMinor).toString(),
    }));

    const holdings = pf.flatMap((p) =>
      p.holdings.map((h) => ({
        accountId: p.account.id,
        accountName: p.account.name,
        currency: p.account.currency,
        securityId: h.securityId,
        ticker: h.ticker,
        name: h.name,
        assetClass: h.assetClass,
        subClass: h.subClass,
        qty: formatDecimal(h.qty),
        avgCost: formatDecimal(h.avgCostPrice),
        price: h.price === null ? null : formatDecimal(h.price),
        priceSource: h.priceSource,
        costMinor: h.costMinor.toString(),
        valueMinor: h.valueMinor.toString(),
        gainMinor: h.gainMinor.toString(),
        gainBp: h.gainBp,
      })),
    );

    // allocation and totals are only added up inside the household currency
    const totalValue = mine.reduce((s, p) => s + p.holdingsValueMinor, 0n);
    const byClass = new Map<string, bigint>();
    for (const p of mine)
      for (const h of p.holdings) byClass.set(h.assetClass, (byClass.get(h.assetClass) ?? 0n) + h.valueMinor);
    const allocation = [...byClass.entries()]
      .sort((x, y) => (y[1] > x[1] ? 1 : -1))
      .map(([assetClass, v]) => ({
        assetClass,
        valueMinor: v.toString(),
        weightBp: totalValue > 0n ? Number((v * 10000n) / totalValue) : 0,
      }));

    const sales = mine.flatMap((p) => p.realized);
    const realizedAll = sales.reduce((s, r) => s + r.gainFifoMinor, 0n);
    const thisFy = sales.filter((r) => r.date >= fy);
    let shortTerm = 0n;
    let longTerm = 0n;
    for (const r of thisFy) {
      // each lot the sale used has its own cost and its own holding period
      const g = gainByTerm(r, r.subClass);
      shortTerm += g.shortMinor;
      longTerm += g.longMinor;
    }

    // an estimate of the tax on this year's sales, only for rupee accounts and only when the household has switched it on
    const lots = thisFy.flatMap((r) => saleLots(r, r.subClass, r.assetClass));
    const est =
      a.settings.showTaxEstimates && a.currency === "INR"
        ? estimateCapitalGains(lots, BigInt(CAPITAL_GAINS_RULES.equityLongExemptRupees) * 100n)
        : null;

    const income = await pool.query<{ n: string }>(
      `SELECT COALESCE(sum(t.amount_minor),0)::text AS n FROM transactions t
         JOIN accounts x ON x.id = t.account_id
        WHERE t.household_id = $1 AND t.activity_label IN ('Dividend','Interest') AND t.amount_minor > 0
          AND t.posted_on >= $2 AND trim(x.currency) = $3 AND ($4::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($4::uuid)))`,
      [a.householdId, fy, a.currency, a.userId],
    );

    // money-weighted return across the household-currency investment accounts
    const accountIds = mine.map((p) => p.account.id);
    let returnBp: number | null = null;
    if (accountIds.length > 0) {
      const flows = await pool.query<{ d: string; amt: string }>(
        `SELECT to_char(posted_on,'YYYY-MM-DD') AS d, amount_minor::text AS amt FROM transactions
          WHERE household_id = $1 AND account_id = ANY($2::uuid[]) AND NOT excluded
            -- only money the investor put in or took out; dividends, interest and fees stay inside the
            -- account and show in its final value, so counting a fee as money taken out would inflate the return
            AND activity_label NOT IN ('Dividend','Interest','Fee')
          ORDER BY posted_on`,
        [a.householdId, accountIds],
      );
      const opening = await pool.query<{ d: string; amt: string }>(
        `SELECT to_char(opening_date,'YYYY-MM-DD') AS d, opening_balance_minor::text AS amt FROM accounts
          WHERE id = ANY($1::uuid[])`,
        [accountIds],
      );
      const cf = [
        ...opening.rows.map((r) => ({ date: r.d, amount: -Number(r.amt) })),
        ...flows.rows.map((r) => ({ date: r.d, amount: -Number(r.amt) })),
        { date: t, amount: Number(mine.reduce((s, p) => s + p.cashMinor + p.holdingsValueMinor, 0n)) },
      ].filter((c) => c.amount !== 0);
      const r = xirr(cf);
      returnBp = r === null ? null : Math.round(r * 10000);
    }

    return {
      currency: a.currency,
      asOf: t,
      totals: {
        holdingsValueMinor: totalValue.toString(),
        costMinor: mine.reduce((s, p) => s + p.costMinor, 0n).toString(),
        unrealisedMinor: mine.reduce((s, p) => s + (p.holdingsValueMinor - p.costMinor), 0n).toString(),
        cashMinor: mine.reduce((s, p) => s + p.cashMinor, 0n).toString(),
        realisedAllTimeMinor: realizedAll.toString(),
        realisedThisYearMinor: thisFy.reduce((s, r) => s + r.gainFifoMinor, 0n).toString(),
        shortTermMinor: shortTerm.toString(),
        longTermMinor: longTerm.toString(),
        incomeThisYearMinor: income.rows[0]?.n ?? "0",
        annualReturnBp: returnBp,
        financialYearStart: fy,
      },
      taxEstimate: est && {
        asOf: CAPITAL_GAINS_RULES.asOf,
        equityShortMinor: est.equityShortMinor.toString(),
        equityLongMinor: est.equityLongMinor.toString(),
        otherLongMinor: est.otherLongMinor.toString(),
        slabMinor: est.slabMinor.toString(),
        vdaMinor: est.vdaMinor.toString(),
        exemptMinor: est.exemptMinor.toString(),
        taxMinor: est.taxMinor.toString(),
        carriedLossMinor: est.carriedLossMinor.toString(),
        stepUpLots: est.stepUpLots,
      },
      accounts,
      holdings,
      allocation,
    };
  });

  /** Month-end value of the holdings for the last N months (household currency accounts). */
  app.get("/api/investments/series", async (request) => {
    const a = requireAuth(request);
    const q = z.object({ months: z.coerce.number().int().min(1).max(60).default(12) }).parse(request.query);
    const t = today(a);
    const [trades, splits, accounts, priceRows] = await Promise.all([
      loadTrades(pool, a.householdId),
      loadSplits(pool, a.householdId),
      pool.query<{ id: string }>(
        `SELECT id FROM accounts WHERE household_id = $1 AND kind IN ('investment','crypto')
            AND trim(currency) = $2 AND ($3::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($3::uuid)))`,
        [a.householdId, a.currency, a.userId],
      ),
      pool.query<{ security_id: string; d: string; price: string }>(
        `SELECT p.security_id, to_char(p.price_date,'YYYY-MM-DD') AS d, p.price::text
           FROM security_prices p JOIN securities s ON s.id = p.security_id WHERE s.household_id = $1`,
        [a.householdId],
      ),
    ]);
    const { ledgerAsOf, valueHoldings } = await import("@financer/core");
    const prices = new Map<string, { date: string; price: bigint }[]>();
    for (const r of priceRows.rows) {
      const l = prices.get(r.security_id) ?? [];
      l.push({ date: r.d, price: parseDecimal(r.price) ?? 0n });
      prices.set(r.security_id, l);
    }
    const ids = new Set(accounts.rows.map((r) => r.id));
    const points: { month: string; date: string; valueMinor: string }[] = [];
    for (let i = q.months - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 - i + 1, 0));
      let date = d.toISOString().slice(0, 10);
      if (date > t) date = t;
      let total = 0n;
      for (const id of ids) {
        const mine = trades.filter((x) => x.accountId === id && x.date <= date);
        if (mine.length === 0) continue;
        const ledger = ledgerAsOf(a.currency, mine, splits, date);
        total += valueHoldings(a.currency, ledger.positions(), prices, date).reduce(
          (s, h) => s + h.valueMinor,
          0n,
        );
      }
      points.push({ month: date.slice(0, 7), date, valueMinor: total.toString() });
    }
    return { currency: a.currency, points };
  });

  /** Every sale with its gain and holding period; the basis for a capital-gains statement. */
  app.get("/api/investments/realized", async (request) => {
    const a = requireAuth(request);
    const q = z.object({ from: IsoDateString.optional(), to: IsoDateString.optional() }).parse(request.query);
    const t = today(a);
    const from = q.from ?? fyStart(t);
    const to = q.to ?? t;
    const pf = await loadPortfolio(pool, a.householdId, t, a.userId);
    const rows = pf.flatMap((p) =>
      p.realized
        .filter((r) => r.date >= from && r.date <= to)
        .map((r) => {
          const long = r.parts.length > 0 && r.parts.every((x) => isLongTerm(x.acquired, r.date, r.subClass));
          const mixed = r.parts.some((x) => isLongTerm(x.acquired, r.date, r.subClass)) && !long;
          return {
            tradeId: r.tradeId,
            date: r.date,
            account: p.account.name,
            currency: p.account.currency,
            ticker: r.ticker,
            qty: formatDecimal(r.qty),
            proceedsMinor: r.proceedsMinor.toString(),
            costMinor: r.costFifoMinor.toString(),
            gainMinor: r.gainFifoMinor.toString(),
            costAverageMinor: r.costAverageMinor.toString(),
            gainAverageMinor: r.gainAverageMinor.toString(),
            term: long ? "long" : mixed ? "mixed" : "short",
            heldDays: Math.min(...r.parts.map((x) => x.heldDays)),
          };
        }),
    );
    rows.sort((x, y) => y.date.localeCompare(x.date));
    return { from, to, rows, method: "first-in-first-out" };
  });
}
