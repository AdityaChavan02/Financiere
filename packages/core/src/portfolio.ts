/**
 * Investment maths in exact integers.
 *
 * Quantities and unit prices are decimals with up to 8 places, carried as bigint scaled by 10^8 (so a
 * fraction of a mutual-fund unit or a satoshi is exact). Money values are minor units of the account's
 * currency. Nothing here uses floating point.
 */
import type { GainLot } from "./capitalGains.js";
import { exponentOf } from "./money.js";

export const DEC_DIGITS = 8;
const S = 10n ** BigInt(DEC_DIGITS);

/** "12.5" -> 1250000000n. Null for anything that is not a plain decimal with at most 8 places. */
export function parseDecimal(text: string, opts: { allowNegative?: boolean } = {}): bigint | null {
  const m = /^(-)?(\d{1,15})(?:\.(\d{1,8}))?$/.exec(text.trim());
  if (!m) return null;
  if (m[1] && !opts.allowNegative) return null;
  const whole = BigInt(m[2] as string);
  const frac = BigInt(((m[3] ?? "") + "0".repeat(DEC_DIGITS)).slice(0, DEC_DIGITS));
  const v = whole * S + frac;
  return m[1] ? -v : v;
}

export function formatDecimal(scaled: bigint): string {
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const whole = abs / S;
  const frac = (abs % S).toString().padStart(DEC_DIGITS, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

/** qty x unit price in minor units of `currency`, rounded half away from zero. */
export function valueMinor(qty: bigint, price: bigint, currency: string): bigint {
  const num = qty * price * 10n ** BigInt(exponentOf(currency));
  const den = S * S;
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = (abs * 2n + den) / (den * 2n);
  return neg ? -q : q;
}

/** The unit price (scaled) that makes `qty` worth `amountMinor`; used to read a price off a trade. */
export function unitPrice(amountMinor: bigint, qty: bigint, currency: string): bigint {
  if (qty === 0n) return 0n;
  const num = amountMinor * S * S;
  const den = qty * 10n ** BigInt(exponentOf(currency));
  return (num * 2n + (num < 0n ? -den : den)) / (den * 2n);
}

export interface TradeEvent {
  id: string;
  securityId: string;
  date: string;
  /** Signed: positive buys, negative sells. Scaled by 10^8. */
  qty: bigint;
  /** Unit price scaled by 10^8. */
  price: bigint;
  /** Fee in minor units, always >= 0. Adds to a buy's cost and reduces a sale's proceeds. */
  feeMinor: bigint;
}

export interface SplitEvent {
  securityId: string;
  date: string;
  /** New units per `den` old units: 2:1 is num 2, den 1. A 1:1 bonus is 2:1. */
  num: bigint;
  den: bigint;
}

export interface PricePoint {
  date: string;
  price: bigint;
}

type Event = ({ kind: "trade" } & TradeEvent) | ({ kind: "split" } & SplitEvent);

interface Lot {
  date: string;
  qty: bigint;
  costMinor: bigint;
}

interface Book {
  lots: Lot[];
  /** Average-cost totals, maintained alongside the lots. */
  totalQty: bigint;
  totalCostMinor: bigint;
  lastTradePrice: bigint | null;
}

function emptyBook(): Book {
  return { lots: [], totalQty: 0n, totalCostMinor: 0n, lastTradePrice: null };
}

export interface RealizedSale {
  tradeId: string;
  securityId: string;
  date: string;
  qty: bigint;
  proceedsMinor: bigint;
  /** Cost of the units sold, first-in-first-out (the method used for Indian capital gains). */
  costFifoMinor: bigint;
  /** Cost of the units sold at the running average cost (the portfolio view). */
  costAverageMinor: bigint;
  gainFifoMinor: bigint;
  gainAverageMinor: bigint;
  /** Days the oldest consumed lot was held, and the youngest: a sale can mix terms. */
  parts: { qty: bigint; acquired: string; heldDays: number; costMinor: bigint }[];
}

export interface Position {
  securityId: string;
  qty: bigint;
  costMinor: bigint;
  avgCostPrice: bigint;
  lastTradePrice: bigint | null;
}

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) return 0n;
  const neg = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const q = (a * 2n + b) / (b * 2n);
  return neg ? -q : q;
}

export class Ledger {
  private readonly books = new Map<string, Book>();
  readonly realized: RealizedSale[] = [];
  private readonly currency: string;

  constructor(currency: string) {
    this.currency = currency;
  }

  private book(id: string): Book {
    let b = this.books.get(id);
    if (!b) {
      b = emptyBook();
      this.books.set(id, b);
    }
    return b;
  }

  applySplit(s: SplitEvent): void {
    const b = this.book(s.securityId);
    if (s.num <= 0n || s.den <= 0n) return;
    for (const l of b.lots) l.qty = divRound(l.qty * s.num, s.den);
    b.totalQty = b.lots.reduce((x, l) => x + l.qty, 0n);
    if (b.lastTradePrice !== null) b.lastTradePrice = divRound(b.lastTradePrice * s.den, s.num);
  }

  applyTrade(t: TradeEvent): void {
    const b = this.book(t.securityId);
    b.lastTradePrice = t.price;
    if (t.qty > 0n) {
      const cost = valueMinor(t.qty, t.price, this.currency) + t.feeMinor;
      b.lots.push({ date: t.date, qty: t.qty, costMinor: cost });
      b.totalQty += t.qty;
      b.totalCostMinor += cost;
      return;
    }
    if (t.qty === 0n) return;
    let want = -t.qty;
    if (want > b.totalQty) want = b.totalQty; // callers validate; never go below zero here
    const proceeds = valueMinor(want, t.price, this.currency) - t.feeMinor;
    // average-cost basis of the units leaving
    const avgCost = b.totalQty === 0n ? 0n : divRound(b.totalCostMinor * want, b.totalQty);
    // FIFO
    let left = want;
    let fifoCost = 0n;
    const parts: RealizedSale["parts"] = [];
    while (left > 0n && b.lots.length > 0) {
      const lot = b.lots[0] as Lot;
      const take = lot.qty <= left ? lot.qty : left;
      const cost = take === lot.qty ? lot.costMinor : divRound(lot.costMinor * take, lot.qty);
      parts.push({ qty: take, acquired: lot.date, heldDays: daysBetween(lot.date, t.date), costMinor: cost });
      fifoCost += cost;
      lot.qty -= take;
      lot.costMinor -= cost;
      left -= take;
      if (lot.qty === 0n) b.lots.shift();
    }
    b.totalQty -= want;
    b.totalCostMinor -= avgCost;
    if (b.totalQty === 0n) b.totalCostMinor = 0n;
    this.realized.push({
      tradeId: t.id,
      securityId: t.securityId,
      date: t.date,
      qty: want,
      proceedsMinor: proceeds,
      costFifoMinor: fifoCost,
      costAverageMinor: avgCost,
      gainFifoMinor: proceeds - fifoCost,
      gainAverageMinor: proceeds - avgCost,
      parts,
    });
  }

  positions(): Position[] {
    const out: Position[] = [];
    for (const [securityId, b] of this.books) {
      if (b.totalQty === 0n) continue;
      out.push({
        securityId,
        qty: b.totalQty,
        costMinor: b.totalCostMinor,
        avgCostPrice: unitPrice(b.totalCostMinor, b.totalQty, this.currency),
        lastTradePrice: b.lastTradePrice,
      });
    }
    return out;
  }
}

function sorted(trades: readonly TradeEvent[], splits: readonly SplitEvent[]): Event[] {
  const ev: Event[] = [
    ...trades.map((t) => ({ kind: "trade" as const, ...t })),
    ...splits.map((s) => ({ kind: "split" as const, ...s })),
  ];
  // a split takes effect before trades on its date; ties keep insertion order (stable sort)
  return ev.sort(
    (a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === "split" ? -1 : 1),
  );
}

/** Replay everything up to and including `asOf`. */
export function ledgerAsOf(
  currency: string,
  trades: readonly TradeEvent[],
  splits: readonly SplitEvent[],
  asOf: string,
): Ledger {
  const l = new Ledger(currency);
  for (const e of sorted(trades, splits)) {
    if (e.date > asOf) break;
    if (e.kind === "split") l.applySplit(e);
    else l.applyTrade(e);
  }
  return l;
}

/**
 * The first date on which selling would take a holding below zero, or null. Used to refuse a trade
 * (or an edit) that would leave the books holding units nobody bought.
 */
export function firstNegativePosition(
  trades: readonly TradeEvent[],
  splits: readonly SplitEvent[],
): { securityId: string; date: string } | null {
  const held = new Map<string, bigint>();
  for (const e of sorted(trades, splits)) {
    if (e.kind === "split") {
      const q = held.get(e.securityId) ?? 0n;
      held.set(e.securityId, divRound(q * e.num, e.den));
    } else {
      const q = (held.get(e.securityId) ?? 0n) + e.qty;
      if (q < 0n) return { securityId: e.securityId, date: e.date };
      held.set(e.securityId, q);
    }
  }
  return null;
}

/** Latest price on or before a date, from the recorded prices; falls back to the last trade price. */
export function priceAsOf(
  prices: readonly PricePoint[],
  date: string,
  lastTradePrice: bigint | null,
): { price: bigint; source: "recorded" | "trade" } | null {
  let best: PricePoint | undefined;
  for (const p of prices) if (p.date <= date && (!best || p.date > best.date)) best = p;
  if (best) return { price: best.price, source: "recorded" };
  return lastTradePrice === null ? null : { price: lastTradePrice, source: "trade" };
}

export interface HoldingLine {
  securityId: string;
  qty: bigint;
  costMinor: bigint;
  avgCostPrice: bigint;
  price: bigint | null;
  priceSource: "recorded" | "trade" | "none";
  valueMinor: bigint;
  gainMinor: bigint;
  /** Basis points of cost: 1250 = +12.50%. Null when cost is zero. */
  gainBp: number | null;
}

export function valueHoldings(
  currency: string,
  positions: readonly Position[],
  pricesBySecurity: ReadonlyMap<string, readonly PricePoint[]>,
  asOf: string,
): HoldingLine[] {
  return positions.map((p) => {
    const px = priceAsOf(pricesBySecurity.get(p.securityId) ?? [], asOf, p.lastTradePrice);
    const value = px ? valueMinor(p.qty, px.price, currency) : 0n;
    const gain = px ? value - p.costMinor : 0n;
    return {
      securityId: p.securityId,
      qty: p.qty,
      costMinor: p.costMinor,
      avgCostPrice: p.avgCostPrice,
      price: px?.price ?? null,
      priceSource: px?.source ?? "none",
      valueMinor: value,
      gainMinor: gain,
      gainBp: px && p.costMinor > 0n ? Number((gain * 10000n) / p.costMinor) : null,
    };
  });
}

/** Holding-period threshold (days) after which a gain is long-term, by kind of asset (India, indicative). */
export function longTermDays(subClass: string): number {
  return longTermMonths(subClass) === 12 ? 365 : 730;
}

/** Months an asset must be held for its gain to be long-term (India, indicative: listed equity 12, else 24). */
export function longTermMonths(subClass: string): number {
  switch (subClass) {
    case "stock":
    case "etf":
    case "mutual_fund":
      return 12;
    default:
      return 24;
  }
}

/**
 * Long-term when held for more than the period in calendar months ("more than 12 months"), so a leap year
 * or a 31-day month never moves a sale across the line: bought 2024-03-15, sold 2025-03-15 is short-term,
 * sold 2025-03-16 is long-term.
 */
export function isLongTerm(acquired: string, sold: string, subClass: string): boolean {
  const [y, m, d] = acquired.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + longTermMonths(subClass);
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const anniversary = `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
  return sold > anniversary;
}

/**
 * A sale's gain split by holding period. Each lot it used has its own cost, so each part's gain is its share of
 * the proceeds less its own cost (not the total gain shared by units). The parts add up to the sale's gain exactly.
 */
export function gainByTerm(sale: RealizedSale, subClass: string): { shortMinor: bigint; longMinor: bigint } {
  let shortMinor = 0n;
  let longMinor = 0n;
  let proceedsLeft = sale.proceedsMinor;
  sale.parts.forEach((part, i) => {
    const last = i === sale.parts.length - 1;
    const proceeds = last
      ? proceedsLeft
      : sale.qty === 0n
        ? 0n
        : divRound(sale.proceedsMinor * part.qty, sale.qty);
    proceedsLeft -= proceeds;
    const gain = proceeds - part.costMinor;
    if (isLongTerm(part.acquired, sale.date, subClass)) longMinor += gain;
    else shortMinor += gain;
  });
  return { shortMinor, longMinor };
}

export interface CashFlow {
  date: string;
  /** Money the investor put in is negative, money taken out (or the final value) is positive. */
  amount: number;
}

/**
 * Annualised money-weighted return (XIRR). This is a rate, not an amount, so floating point is fine.
 * Returns null when it cannot be defined (no sign change, or no convergence).
 */
export function xirr(flows: readonly CashFlow[]): number | null {
  const f = flows.filter((c) => Number.isFinite(c.amount) && c.amount !== 0);
  if (f.length < 2) return null;
  if (!f.some((c) => c.amount < 0) || !f.some((c) => c.amount > 0)) return null;
  const t0 = Date.parse(
    `${f.reduce((m, c) => (c.date < m ? c.date : m), (f[0] as CashFlow).date)}T00:00:00Z`,
  );
  const years = (d: string) => (Date.parse(`${d}T00:00:00Z`) - t0) / (365 * 86_400_000);
  const npv = (r: number) => f.reduce((s, c) => s + c.amount / (1 + r) ** years(c.date), 0);
  // bisection on a wide bracket: slow but cannot diverge
  let lo = -0.9999;
  let hi = 100;
  let flo = npv(lo);
  const fhi = npv(hi);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-7) return mid;
    if (flo * fm < 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}

/** The lots a sale used, each with its own acquisition date and gain (proceeds shared by units, less that lot's own cost). */
export function saleLots(sale: RealizedSale, subClass: string, assetClass: string): GainLot[] {
  let proceedsLeft = sale.proceedsMinor;
  return sale.parts.map((part, i) => {
    const last = i === sale.parts.length - 1;
    const proceeds = last
      ? proceedsLeft
      : sale.qty === 0n
        ? 0n
        : divRound(sale.proceedsMinor * part.qty, sale.qty);
    proceedsLeft -= proceeds;
    return { subClass, assetClass, acquired: part.acquired, sold: sale.date, gainMinor: proceeds - part.costMinor };
  });
}
