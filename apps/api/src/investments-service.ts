/**
 * Investments read-model: replays trades and splits per account (exact integer maths in core),
 * values them at the latest recorded price, and keeps `holdings_current` in step so an account's
 * balance (cash + holdings) can be read straight from the database.
 */
import {
  formatDecimal,
  type HoldingLine,
  ledgerAsOf,
  type PricePoint,
  parseDecimal,
  type RealizedSale,
  type SplitEvent,
  type TradeEvent,
  valueHoldings,
} from "@financer/core";
import type pg from "pg";

type Db = Pick<pg.Pool, "query">;

const dec = (s: string, neg = false): bigint => parseDecimal(s, { allowNegative: neg }) ?? 0n;

export interface AccountMeta {
  id: string;
  name: string;
  currency: string;
  kind: string;
}

export async function loadTrades(
  db: Db,
  householdId: string,
  accountId?: string,
): Promise<(TradeEvent & { accountId: string; settlesCash: boolean; cashMinor: bigint })[]> {
  const { rows } = await db.query<{
    id: string;
    security_id: string;
    account_id: string;
    d: string;
    qty: string;
    price: string;
    fee_minor: string;
    settles_cash: boolean;
    cash_minor: string;
  }>(
    `SELECT id, security_id, account_id, to_char(trade_date,'YYYY-MM-DD') AS d, qty::text, price::text,
            fee_minor::text, settles_cash, cash_minor::text
       FROM trades WHERE household_id = $1 ${accountId ? "AND account_id = $2" : ""}
      ORDER BY trade_date, created_at, id`,
    accountId ? [householdId, accountId] : [householdId],
  );
  return rows.map((r) => ({
    id: r.id,
    securityId: r.security_id,
    accountId: r.account_id,
    date: r.d,
    qty: dec(r.qty, true),
    price: dec(r.price),
    feeMinor: BigInt(r.fee_minor),
    settlesCash: r.settles_cash,
    cashMinor: BigInt(r.cash_minor),
  }));
}

export async function loadSplits(db: Db, householdId: string): Promise<SplitEvent[]> {
  const { rows } = await db.query<{ security_id: string; d: string; num: number; den: number }>(
    `SELECT s.security_id, to_char(s.split_date,'YYYY-MM-DD') AS d, s.num, s.den
       FROM security_splits s JOIN securities x ON x.id = s.security_id WHERE x.household_id = $1
      ORDER BY s.split_date`,
    [householdId],
  );
  return rows.map((r) => ({ securityId: r.security_id, date: r.d, num: BigInt(r.num), den: BigInt(r.den) }));
}

export async function loadPrices(db: Db, householdId: string): Promise<Map<string, PricePoint[]>> {
  const { rows } = await db.query<{ security_id: string; d: string; price: string }>(
    `SELECT p.security_id, to_char(p.price_date,'YYYY-MM-DD') AS d, p.price::text
       FROM security_prices p JOIN securities x ON x.id = p.security_id WHERE x.household_id = $1`,
    [householdId],
  );
  const m = new Map<string, PricePoint[]>();
  for (const r of rows) {
    const l = m.get(r.security_id) ?? [];
    l.push({ date: r.d, price: dec(r.price) });
    m.set(r.security_id, l);
  }
  return m;
}

/** Recompute what one account holds today and store it. Cheap: one account's trades. */
export async function refreshHoldings(
  db: Db,
  householdId: string,
  accountId: string,
  today: string,
): Promise<void> {
  const acct = await db.query<{ currency: string }>(
    "SELECT trim(currency) AS currency FROM accounts WHERE id = $1 AND household_id = $2",
    [accountId, householdId],
  );
  const currency = acct.rows[0]?.currency;
  if (!currency) return;
  const [trades, splits, prices] = await Promise.all([
    loadTrades(db, householdId, accountId),
    loadSplits(db, householdId),
    loadPrices(db, householdId),
  ]);
  const ledger = ledgerAsOf(currency, trades, splits, today);
  const lines = valueHoldings(currency, ledger.positions(), prices, today);
  await db.query("DELETE FROM holdings_current WHERE account_id = $1", [accountId]);
  if (lines.length === 0) return;
  await db.query(
    `INSERT INTO holdings_current (account_id, security_id, qty, cost_minor, price, value_minor, as_of)
     SELECT $1, s, q::numeric, c::bigint, p::numeric, v::bigint, $7::date
       FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[]) AS t(s, q, c, p, v)`,
    [
      accountId,
      lines.map((l) => l.securityId),
      lines.map((l) => formatDecimal(l.qty)),
      lines.map((l) => l.costMinor.toString()),
      lines.map((l) => (l.price === null ? null : formatDecimal(l.price))),
      lines.map((l) => l.valueMinor.toString()),
      today,
    ],
  );
}

export async function refreshAccountsHolding(
  db: Db,
  householdId: string,
  securityId: string,
  today: string,
): Promise<void> {
  const { rows } = await db.query<{ account_id: string }>(
    "SELECT DISTINCT account_id FROM trades WHERE household_id = $1 AND security_id = $2",
    [householdId, securityId],
  );
  for (const r of rows) await refreshHoldings(db, householdId, r.account_id, today);
}

export interface AccountPortfolio {
  account: AccountMeta;
  holdings: (HoldingLine & { ticker: string; name: string; assetClass: string; subClass: string })[];
  realized: (RealizedSale & { ticker: string; subClass: string; assetClass: string })[];
  cashMinor: bigint;
  holdingsValueMinor: bigint;
  costMinor: bigint;
}

/** Everything the portfolio screens need, for every account that holds securities. */
/** `viewerId` limits it to accounts that person may see; null (jobs) means all of them. */
export async function loadPortfolio(
  db: Db,
  householdId: string,
  today: string,
  viewerId: string | null = null,
): Promise<AccountPortfolio[]> {
  const [trades, splits, prices, accounts, securities] = await Promise.all([
    loadTrades(db, householdId),
    loadSplits(db, householdId),
    loadPrices(db, householdId),
    db.query<{ id: string; name: string; currency: string; kind: string; opening: string; txsum: string }>(
      `SELECT a.id, a.name, trim(a.currency) AS currency, a.kind, a.opening_balance_minor::text AS opening,
              COALESCE(t.total_minor,0)::text AS txsum
         FROM accounts a LEFT JOIN account_totals t ON t.account_id = a.id
        WHERE a.household_id = $1 AND a.kind IN ('investment','crypto') AND NOT a.archived
          AND ($2::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($2::uuid)))`,
      [householdId, viewerId],
    ),
    db.query<{ id: string; ticker: string; name: string; asset_class: string; sub_class: string }>(
      "SELECT id, ticker, name, asset_class, sub_class FROM securities WHERE household_id = $1",
      [householdId],
    ),
  ]);
  const sec = new Map(securities.rows.map((s) => [s.id, s]));
  const out: AccountPortfolio[] = [];
  for (const a of accounts.rows) {
    const mine = trades.filter((t) => t.accountId === a.id);
    if (mine.length === 0) continue;
    const ledger = ledgerAsOf(a.currency, mine, splits, today);
    const lines = valueHoldings(a.currency, ledger.positions(), prices, today);
    const holdings = lines.map((l) => {
      const s = sec.get(l.securityId);
      return {
        ...l,
        ticker: s?.ticker ?? "?",
        name: s?.name ?? "",
        assetClass: s?.asset_class ?? "equity",
        subClass: s?.sub_class ?? "stock",
      };
    });
    const realized = ledger.realized.map((r) => ({
      ...r,
      ticker: sec.get(r.securityId)?.ticker ?? "?",
      subClass: sec.get(r.securityId)?.sub_class ?? "stock",
      assetClass: sec.get(r.securityId)?.asset_class ?? "equity",
    }));
    const cash =
      BigInt(a.opening) +
      BigInt(a.txsum) +
      mine.filter((t) => t.settlesCash).reduce((s, t) => s + t.cashMinor, 0n);
    out.push({
      account: { id: a.id, name: a.name, currency: a.currency, kind: a.kind },
      holdings,
      realized,
      cashMinor: cash,
      holdingsValueMinor: holdings.reduce((s, h) => s + h.valueMinor, 0n),
      costMinor: holdings.reduce((s, h) => s + h.costMinor, 0n),
    });
  }
  return out;
}

/**
 * How much of each account's balance is market movement and income rather than money put in:
 * unrealised gain + realised gain + dividends and interest. Used for goals that count contributions only.
 */
export async function marketGainByAccount(
  db: Db,
  householdId: string,
  accountIds: string[],
  today: string,
): Promise<Map<string, bigint>> {
  const out = new Map<string, bigint>();
  if (accountIds.length === 0) return out;
  const pf = await loadPortfolio(db, householdId, today);
  const income = await db.query<{ account_id: string; n: string }>(
    `SELECT account_id, sum(amount_minor)::text AS n FROM transactions
      WHERE household_id = $1 AND account_id = ANY($2::uuid[]) AND amount_minor > 0
        AND activity_label IN ('Dividend','Interest') GROUP BY account_id`,
    [householdId, accountIds],
  );
  const inc = new Map(income.rows.map((r) => [r.account_id, BigInt(r.n)]));
  for (const id of accountIds) {
    const p = pf.find((x) => x.account.id === id);
    const unrealised = p ? p.holdings.reduce((s, h) => s + h.gainMinor, 0n) : 0n;
    const realised = p ? p.realized.reduce((s, r) => s + r.gainFifoMinor, 0n) : 0n;
    out.set(id, unrealised + realised + (inc.get(id) ?? 0n));
  }
  return out;
}

/** What an investment account was worth on a date: register + trade cash + holdings at that day's prices. */
export async function accountValueAsOf(
  db: Db,
  householdId: string,
  accountId: string,
  date: string,
): Promise<bigint> {
  const a = await db.query<{ currency: string; opening: string; txsum: string }>(
    `SELECT trim(a.currency) AS currency, a.opening_balance_minor::text AS opening,
            COALESCE((SELECT sum(amount_minor) FROM transactions t WHERE t.account_id = a.id AND t.posted_on <= $3::date),0)::text AS txsum
       FROM accounts a WHERE a.id = $1 AND a.household_id = $2`,
    [accountId, householdId, date],
  );
  const row = a.rows[0];
  if (!row) return 0n;
  const [trades, splits, prices] = await Promise.all([
    loadTrades(db, householdId, accountId),
    loadSplits(db, householdId),
    loadPrices(db, householdId),
  ]);
  const upTo = trades.filter((t) => t.date <= date);
  const ledger = ledgerAsOf(row.currency, upTo, splits, date);
  const holdings = valueHoldings(row.currency, ledger.positions(), prices, date).reduce(
    (s, h) => s + h.valueMinor,
    0n,
  );
  const cash = upTo.filter((t) => t.settlesCash).reduce((s, t) => s + t.cashMinor, 0n);
  return BigInt(row.opening) + BigInt(row.txsum) + cash + holdings;
}
