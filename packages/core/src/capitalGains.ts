/**
 * An estimate of the tax on a year's investment sales, from the rules in force for sales after 23 July 2024 (Finance (No. 2)
 * Act 2024, unchanged for FY 2026-27 as far as public summaries show; the Income-tax Act 2025 renumbers the sections only).
 *
 * This is an estimate for a person to talk over with an accountant, not a return. It leaves out surcharge and the 4% cess,
 * the pre-2018 equity cost step-up, property (held as an account here, not as sales), carry-forward of losses from earlier
 * years, and the person's own slab, so gains taxed "at your slab" are shown as an amount added to income, not as tax.
 * `CAPITAL_GAINS_RULES.asOf` is the date the rates were last checked; change both together.
 */

export const CAPITAL_GAINS_RULES = {
  asOf: "2026-10-31",
  /** rates in basis points of the gain (2000 = 20%) */
  equityShortBp: 2000,
  equityLongBp: 1250,
  otherLongBp: 1250,
  vdaBp: 3000,
  /** yearly long-term gain on listed equity and equity funds that is not taxed, in rupees (INR only) */
  equityLongExemptRupees: 125_000,
  /** a debt fund bought on or after this day is taxed at the person's slab whatever the holding period */
  debtFundSlabFrom: "2023-04-01",
  /** equity bought before this day keeps a higher cost step-up the app cannot compute */
  equityStepUpBefore: "2018-02-01",
} as const;

export type GainRule =
  /** shares and equity-oriented funds or ETFs: 20% short, 12.5% long above the yearly exemption; long after 12 months */
  | "equity"
  /** debt funds bought on or after 1 April 2023: slab rate, always short-term */
  | "slab_always"
  /** gold ETFs, bonds, metals, collectibles, other: slab rate if short, 12.5% if long (12 or 24 months) */
  | "other"
  /** crypto and other virtual digital assets: 30% on any gain, no setting off of losses */
  | "vda";

export interface GainLot {
  subClass: string;
  assetClass: string;
  acquired: string;
  sold: string;
  gainMinor: bigint;
}

/** Which tax rule a sale's lot falls under. */
export function gainRule(subClass: string, assetClass: string, acquired: string): GainRule {
  if (subClass === "cryptocurrency") return "vda";
  if (subClass === "stock") return "equity";
  if ((subClass === "etf" || subClass === "mutual_fund") && assetClass === "equity") return "equity";
  if (
    (subClass === "etf" || subClass === "mutual_fund") &&
    assetClass === "fixed_income" &&
    acquired >= CAPITAL_GAINS_RULES.debtFundSlabFrom
  )
    return "slab_always";
  return "other";
}

/** Months to hold before a gain is long-term under that rule (null when it is never long-term). */
export function gainRuleMonths(rule: GainRule, subClass: string): number | null {
  if (rule === "slab_always" || rule === "vda") return null;
  if (rule === "equity") return 12;
  // listed ETFs and units of listed funds: 12 months; everything else (unlisted fund units, metals, collectibles, bonds): 24
  return subClass === "etf" ? 12 : 24;
}

const addMonths = (iso: string, months: number): string => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
};

export interface GainEstimate {
  /** gains after setting off losses, in minor units, per pool */
  equityShortMinor: bigint;
  equityLongMinor: bigint;
  otherLongMinor: bigint;
  /** gains taxed at the person's slab: added to income, not taxed here */
  slabMinor: bigint;
  vdaMinor: bigint;
  /** long-term equity gain that falls inside the yearly exemption */
  exemptMinor: bigint;
  /** tax before surcharge and cess, on everything except the slab gains */
  taxMinor: bigint;
  /** losses left over after setting off, to carry forward (not counted in the tax) */
  carriedLossMinor: bigint;
  /** sales of equity bought before 1 Feb 2018: the real cost may be higher than the one recorded */
  stepUpLots: number;
}

const pct = (n: bigint, bp: number) => (n * BigInt(bp)) / 10000n;

/**
 * Sorts lots into the tax pools, sets losses off the way the Act allows (a short-term loss against any gain, a long-term
 * loss only against long-term gains, a crypto loss against nothing), and returns the gains and the tax on them.
 * `exemptMinor` is the yearly equity exemption in minor units of the currency (0 when the currency is not rupees).
 */
export function estimateCapitalGains(lots: readonly GainLot[], exemptMinorLimit: bigint): GainEstimate {
  let sEq = 0n;
  let sSlab = 0n; // short-term "other" and slab-always funds
  let lEq = 0n;
  let lOth = 0n;
  let vda = 0n;
  let stepUpLots = 0;
  for (const l of lots) {
    const rule = gainRule(l.subClass, l.assetClass, l.acquired);
    if (rule === "vda") {
      if (l.gainMinor > 0n) vda += l.gainMinor; // a crypto loss is set off against nothing
      continue;
    }
    if (rule === "slab_always") {
      sSlab += l.gainMinor;
      continue;
    }
    const months = gainRuleMonths(rule, l.subClass) as number;
    const long = l.sold > addMonths(l.acquired, months);
    if (rule === "equity") {
      if (long) {
        lEq += l.gainMinor;
        if (l.acquired < CAPITAL_GAINS_RULES.equityStepUpBefore) stepUpLots++;
      } else sEq += l.gainMinor;
    } else if (long) lOth += l.gainMinor;
    else sSlab += l.gainMinor;
  }

  // short-term losses first: against the short pool taxed at 20%, then the slab pool, then the long pools
  const absorb = (loss: bigint, ...targets: ("sEq" | "sSlab" | "lEq" | "lOth")[]): bigint => {
    let left = -loss;
    for (const t of targets) {
      const have = t === "sEq" ? sEq : t === "sSlab" ? sSlab : t === "lEq" ? lEq : lOth;
      if (have <= 0n || left <= 0n) continue;
      const take = have < left ? have : left;
      if (t === "sEq") sEq -= take;
      else if (t === "sSlab") sSlab -= take;
      else if (t === "lEq") lEq -= take;
      else lOth -= take;
      left -= take;
    }
    return left;
  };
  let carried = 0n;
  if (sEq < 0n) {
    const loss = sEq;
    sEq = 0n;
    carried += absorb(loss, "sSlab", "lEq", "lOth");
  }
  if (sSlab < 0n) {
    const loss = sSlab;
    sSlab = 0n;
    carried += absorb(loss, "sEq", "lEq", "lOth");
  }
  if (lEq < 0n) {
    const loss = lEq;
    lEq = 0n;
    carried += absorb(loss, "lOth");
  }
  if (lOth < 0n) {
    const loss = lOth;
    lOth = 0n;
    carried += absorb(loss, "lEq");
  }

  const exempt = lEq < exemptMinorLimit ? lEq : exemptMinorLimit;
  const tax =
    pct(sEq, CAPITAL_GAINS_RULES.equityShortBp) +
    pct(lEq - exempt, CAPITAL_GAINS_RULES.equityLongBp) +
    pct(lOth, CAPITAL_GAINS_RULES.otherLongBp) +
    pct(vda, CAPITAL_GAINS_RULES.vdaBp);
  return {
    equityShortMinor: sEq,
    equityLongMinor: lEq,
    otherLongMinor: lOth,
    slabMinor: sSlab,
    vdaMinor: vda,
    exemptMinor: exempt,
    taxMinor: tax,
    carriedLossMinor: carried,
    stepUpLots,
  };
}
