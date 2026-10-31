/**
 * One calculation of "what the household is worth", used by the dashboard, the plan and the assistant so they
 * can never disagree. It reads three places that all hold value: accounts (with their balances or latest
 * valuations), physical holdings (gold, bonds, deposits at the latest daily rate) and recorded properties.
 *
 * Rules that keep the figure honest:
 *  - Only accounts the person may see, not archived, not excluded from reports.
 *  - A foreign amount is converted at the latest rate within the lookback; with no rate it is left out and
 *    counted, never guessed. The oldest rate date used is returned so a screen can say how fresh it is.
 *  - A property linked to an account is not added again: the account already carries its value.
 */
import {
  type AssetClass,
  assetClassOfAccount,
  convertMinor,
  LIABILITY_KINDS,
  netWorth,
  pickRate,
  type RateRow,
} from "@financer/core";
import type pg from "pg";
import { loadRates } from "./fx-service.js";

/** How a physical holding counts in the plan's allocation. */
export const HOLDING_CLASS: Record<string, AssetClass | null> = {
  gold: "gold",
  jewellery: "gold",
  sgb: "gold",
  silver: "silver",
  bond: "debt",
  fd: "debt",
  rd: "debt",
  other: null,
};

/** Property kinds that are real estate for the allocation; a vehicle is worth something but is not an investment. */
const REAL_ESTATE = new Set(["home", "land", "commercial"]);

export interface WealthAccount {
  id: string;
  name: string;
  kind: string;
  currency: string;
  balanceMinor: bigint;
  /** in the household currency; null when no rate exists */
  homeMinor: bigint | null;
}

export interface WealthLine {
  key: "accounts" | "holdings" | "properties";
  label: string;
  /** signed: liabilities are negative */
  valueMinor: bigint;
}

export interface Wealth {
  currency: string;
  asOf: string;
  accounts: WealthAccount[];
  /** home-currency totals per account kind, signed like balances */
  byKind: Map<string, bigint>;
  /** invested accounts by the class they belong to (a PPF is debt, a demat is equity), home currency */
  accountsByClass: Record<AssetClass, bigint>;
  holdingsByClass: Record<AssetClass, bigint>;
  holdingsValueMinor: bigint;
  propertiesValueMinor: bigint;
  /** property accounts plus unlinked real-estate records: the part that counts as real estate in the allocation */
  realEstateMinor: bigint;
  assetsMinor: bigint;
  /** the part of the assets that is cash you could spend now (bank and cash accounts); the rest is locked up in investments and property */
  liquidMinor: bigint;
  lockedMinor: bigint;
  liabilitiesMinor: bigint;
  netMinor: bigint;
  otherCurrencyAccounts: number;
  otherCurrencyItems: number;
  /** oldest exchange-rate date that went into the totals; null when no conversion was needed */
  rateAsOf: string | null;
  lines: WealthLine[];
}

const emptyClasses = (): Record<AssetClass, bigint> => ({
  cash: 0n,
  debt: 0n,
  gold: 0n,
  silver: 0n,
  equity: 0n,
  property: 0n,
});

export async function computeWealth(
  pool: Pick<pg.Pool, "query">,
  input: { householdId: string; userId: string; currency: string; today: string; fxLookbackDays: number },
): Promise<Wealth> {
  const { householdId: h, userId: u, currency, today, fxLookbackDays } = input;
  const rates: RateRow[] = await loadRates(pool, h, today, fxLookbackDays);
  let oldestRate: string | null = null;
  const toHome = (minor: bigint, cur: string): bigint | null => {
    if (cur === currency) return minor;
    const hit = pickRate(rates, cur, currency, today, fxLookbackDays);
    if (!hit) return null;
    if (oldestRate === null || hit.date < oldestRate) oldestRate = hit.date;
    return convertMinor(minor, cur, currency, hit.rate);
  };

  const [acc, hold, rateRows, props] = await Promise.all([
    pool.query<{
      id: string;
      name: string;
      kind: string;
      subtype: string;
      currency: string;
      balance: string;
    }>(
      `SELECT a.id, a.name, a.kind, a.subtype, trim(a.currency) AS currency, b.balance_minor::text AS balance
         FROM accounts a JOIN account_balances b ON b.account_id = a.id
        WHERE a.household_id = $1 AND NOT a.archived AND NOT a.exclude_from_reports AND ($2::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($2::uuid)))`,
      [h, u],
    ),
    pool.query<{ kind: string; qty: string; rate_key: string; unit_rate: string | null; currency: string }>(
      `SELECT kind, quantity_milli::text AS qty, rate_key, unit_rate_minor::text AS unit_rate, trim(currency) AS currency
         FROM holdings WHERE household_id = $1 AND status IN ('held','pledged')`,
      [h],
    ),
    pool.query<{ rate_key: string; rate_minor: string }>(
      `SELECT DISTINCT ON (rate_key) rate_key, rate_minor::text FROM holding_rates
        WHERE household_id = $1 AND on_date <= $2::date ORDER BY rate_key, on_date DESC`,
      [h, today],
    ),
    pool.query<{ kind: string; value: string; currency: string }>(
      `SELECT kind, value_minor::text AS value, trim(currency) AS currency FROM properties
        WHERE household_id = $1 AND value_minor IS NOT NULL AND account_id IS NULL`,
      [h],
    ),
  ]);

  // accounts
  let otherCurrencyAccounts = 0;
  const byKind = new Map<string, bigint>();
  const accountsByClass = emptyClasses();
  const accounts: WealthAccount[] = acc.rows.map((r) => {
    const bal = BigInt(r.balance);
    const home = toHome(bal, r.currency);
    if (home === null) otherCurrencyAccounts++;
    else {
      byKind.set(r.kind, (byKind.get(r.kind) ?? 0n) + home);
      const cls = assetClassOfAccount(r.kind, r.subtype);
      if (cls && home > 0n) accountsByClass[cls] += home;
    }
    return { id: r.id, name: r.name, kind: r.kind, currency: r.currency, balanceMinor: bal, homeMinor: home };
  });
  const accountNet = netWorth(
    accounts.flatMap((a) =>
      a.homeMinor === null
        ? []
        : [{ balanceMinor: a.homeMinor, isLiability: LIABILITY_KINDS.includes(a.kind as never) }],
    ),
  );

  // physical holdings at the latest daily rate
  let otherCurrencyItems = 0;
  const rateBy = new Map(rateRows.rows.map((r) => [r.rate_key, BigInt(r.rate_minor)]));
  const holdingsByClass = emptyClasses();
  let holdingsValue = 0n;
  for (const r of hold.rows) {
    const rate = rateBy.get(r.rate_key) ?? (r.unit_rate ? BigInt(r.unit_rate) : null);
    if (rate === null) continue;
    const value = (BigInt(r.qty) * rate + 500n) / 1000n;
    const home = toHome(value, r.currency);
    if (home === null) {
      otherCurrencyItems++;
      continue;
    }
    holdingsValue += home;
    const cls = HOLDING_CLASS[r.kind];
    if (cls) holdingsByClass[cls] += home;
  }

  // recorded properties that are not already an account
  let propertiesValue = 0n;
  let realEstate = 0n;
  for (const r of props.rows) {
    const home = toHome(BigInt(r.value), r.currency);
    if (home === null) {
      otherCurrencyItems++;
      continue;
    }
    propertiesValue += home;
    if (REAL_ESTATE.has(r.kind)) realEstate += home;
  }

  const propertyAccounts = byKind.get("property") ?? 0n;
  const assets = accountNet.assetsMinor + holdingsValue + propertiesValue;
  // liquid is cash in hand and in the bank, never more than the assets and never below zero (an overdraft is not negative cash to spend)
  const liquidRaw = (byKind.get("bank") ?? 0n) + (byKind.get("cash") ?? 0n);
  const liquid = liquidRaw < 0n ? 0n : liquidRaw > assets ? assets : liquidRaw;
  return {
    currency,
    asOf: today,
    accounts,
    byKind,
    accountsByClass,
    holdingsByClass,
    holdingsValueMinor: holdingsValue,
    propertiesValueMinor: propertiesValue,
    realEstateMinor: realEstate + (propertyAccounts > 0n ? propertyAccounts : 0n),
    assetsMinor: assets,
    liquidMinor: liquid,
    lockedMinor: assets - liquid,
    liabilitiesMinor: accountNet.liabilitiesMinor,
    netMinor: assets - accountNet.liabilitiesMinor,
    otherCurrencyAccounts,
    otherCurrencyItems,
    rateAsOf: oldestRate,
    lines: [
      { key: "accounts", label: "Accounts", valueMinor: accountNet.netMinor },
      { key: "holdings", label: "Gold, bonds and deposits", valueMinor: holdingsValue },
      { key: "properties", label: "Properties", valueMinor: propertiesValue },
    ],
  };
}

/**
 * Records what the person could see as their net worth today (one row per person per day, replaced if recorded again). The
 * history is only what was recorded: a day nobody recorded is absent, never worked out afterwards.
 */
export async function recordNetWorth(
  pool: Pick<pg.Pool, "query">,
  input: { householdId: string; userId: string; currency: string; today: string; fxLookbackDays: number },
): Promise<Wealth> {
  const w = await computeWealth(pool, input);
  await pool.query(
    `INSERT INTO net_worth_snapshots (user_id, household_id, snapshot_date, currency, net_minor, assets_minor, liabilities_minor,
                                      liquid_minor, locked_minor, not_counted)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (user_id, snapshot_date) DO UPDATE
       SET currency = $4, net_minor = $5, assets_minor = $6, liabilities_minor = $7, liquid_minor = $8, locked_minor = $9, not_counted = $10`,
    [
      input.userId,
      input.householdId,
      input.today,
      input.currency,
      w.netMinor.toString(),
      w.assetsMinor.toString(),
      w.liabilitiesMinor.toString(),
      w.liquidMinor.toString(),
      w.lockedMinor.toString(),
      w.otherCurrencyAccounts + w.otherCurrencyItems,
    ],
  );
  return w;
}
