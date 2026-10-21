/**
 * Invoice arithmetic, shared by the API (which stores it) and the UI (which previews it as you type).
 * Everything is integer minor units; quantity is in thousandths (1.500 units = 1500) and tax rates are
 * in basis points (18% = 1800). Rounding is half-up per line, then totals are the exact sum of the lines,
 * so what is printed always adds up to what is booked.
 */

export interface InvoiceLineInput {
  description: string;
  hsn?: string;
  quantityMilli: bigint;
  unitPriceMinor: bigint;
  taxRateBp: number;
}

export interface InvoiceLineResult extends InvoiceLineInput {
  amountMinor: bigint; // quantity x unit price, before tax
  taxMinor: bigint;
}

export interface InvoiceTotals {
  lines: InvoiceLineResult[];
  subtotalMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  /** Intrastate supply: tax split into central and state halves. Interstate: all integrated tax. */
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  /** Tax grouped by rate (for the return summary and the printed invoice). */
  byRate: { rateBp: number; taxableMinor: bigint; taxMinor: bigint }[];
}

/** a * b / d rounded half away from zero (non-negative inputs here). */
function mulDivRound(a: bigint, b: bigint, d: bigint): bigint {
  const n = a * b;
  return (n * 2n + d) / (2n * d);
}

export function computeInvoice(lines: readonly InvoiceLineInput[], interstate: boolean): InvoiceTotals {
  const results: InvoiceLineResult[] = lines.map((l) => {
    if (l.quantityMilli <= 0n) throw new RangeError("Quantity must be greater than zero");
    if (l.unitPriceMinor < 0n) throw new RangeError("Price cannot be negative");
    if (!Number.isInteger(l.taxRateBp) || l.taxRateBp < 0 || l.taxRateBp > 10000)
      throw new RangeError("Tax rate must be between 0% and 100%");
    const amountMinor = mulDivRound(l.quantityMilli, l.unitPriceMinor, 1000n);
    const taxMinor = mulDivRound(amountMinor, BigInt(l.taxRateBp), 10000n);
    return { ...l, amountMinor, taxMinor };
  });
  const subtotalMinor = results.reduce((s, l) => s + l.amountMinor, 0n);
  const taxMinor = results.reduce((s, l) => s + l.taxMinor, 0n);
  const byRateMap = new Map<number, { rateBp: number; taxableMinor: bigint; taxMinor: bigint }>();
  for (const l of results) {
    const cur = byRateMap.get(l.taxRateBp) ?? { rateBp: l.taxRateBp, taxableMinor: 0n, taxMinor: 0n };
    cur.taxableMinor += l.amountMinor;
    cur.taxMinor += l.taxMinor;
    byRateMap.set(l.taxRateBp, cur);
  }
  const cgst = interstate ? 0n : taxMinor / 2n;
  return {
    lines: results,
    subtotalMinor,
    taxMinor,
    totalMinor: subtotalMinor + taxMinor,
    cgstMinor: cgst,
    sgstMinor: interstate ? 0n : taxMinor - cgst,
    igstMinor: interstate ? taxMinor : 0n,
    byRate: [...byRateMap.values()].sort((a, b) => a.rateBp - b.rateBp),
  };
}

/** "1.5" -> 1500n; returns null if it is not a clear positive quantity with at most 3 decimals. */
export function parseQuantityMilli(text: string): bigint | null {
  const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(text.trim());
  if (!m) return null;
  const v = BigInt(m[1] as string) * 1000n + BigInt(`${m[2] ?? ""}000`.slice(0, 3));
  return v > 0n ? v : null;
}

/**
 * Indian GST rates offered in the UI. Since 22 September 2025 (GST 2.0) the main slabs are 5%, 18% and 40%; 12%
 * and 28% stay for invoices dated before then, and 0.25% (rough diamonds) and 3% (gold, silver) are special rates.
 */
export const GST_RATES_BP = [0, 25, 300, 500, 1200, 1800, 2800, 4000] as const;
