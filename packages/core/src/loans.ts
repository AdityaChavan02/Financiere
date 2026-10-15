/**
 * Loan maths in exact integer arithmetic.
 *
 * Rates are basis points per year (850 = 8.50%). Everything is computed with bigint fixed-point at a
 * scale of 10^18 so a 30-year schedule does not drift, and each month's interest is rounded half-up to
 * the minor unit exactly once, the way a lender's statement does.
 */

const SCALE = 10n ** 18n;

export interface LoanTerms {
  /** Outstanding principal at the start of the schedule, in minor units (positive). */
  principalMinor: bigint;
  /** Annual rate in basis points. */
  rateBp: number;
  termMonths: number;
  /** First day of the schedule; instalments fall on the same day of each following month. */
  startDate: string;
  /** Later rate changes (variable-rate loans). The payment is recomputed over the remaining term. */
  rateChanges?: readonly { from: string; rateBp: number }[];
}

export interface Instalment {
  n: number;
  date: string;
  paymentMinor: bigint;
  interestMinor: bigint;
  principalMinor: bigint;
  balanceMinor: bigint;
  rateBp: number;
}

export interface LoanSchedule {
  instalments: Instalment[];
  /** The level payment at the opening rate (the figure on the sanction letter). */
  firstPaymentMinor: bigint;
  totalInterestMinor: bigint;
  totalPaidMinor: bigint;
  payoffDate: string;
}

const MAX_TERM_MONTHS = 720;

function divRound(n: bigint, d: bigint): bigint {
  // round half up for non-negative n
  return (n * 2n + d) / (d * 2n);
}

function monthlyRate(rateBp: number): bigint {
  // rate/12 as a fixed-point fraction of SCALE
  return (BigInt(rateBp) * SCALE) / (10000n * 12n);
}

/** Level payment that clears `principal` in `months` instalments at `rateBp`. */
export function levelPayment(principalMinor: bigint, rateBp: number, months: number): bigint {
  if (principalMinor <= 0n || months <= 0) return 0n;
  if (rateBp <= 0) return divRound(principalMinor, BigInt(months));
  const r = monthlyRate(rateBp);
  // growth = (1 + r)^months, kept at SCALE
  let growth = SCALE;
  for (let i = 0; i < months; i++) growth = (growth * (SCALE + r)) / SCALE;
  // payment = P * r * growth / (growth - 1)
  const numerator = principalMinor * r * growth;
  const denominator = (growth - SCALE) * SCALE;
  return divRound(numerator, denominator);
}

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${ny}-${String(nm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function amortize(terms: LoanTerms): LoanSchedule {
  const { principalMinor, termMonths, startDate } = terms;
  if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > MAX_TERM_MONTHS) {
    throw new RangeError(`termMonths must be 1..${MAX_TERM_MONTHS}`);
  }
  if (principalMinor <= 0n) throw new RangeError("principal must be positive");
  if (!Number.isInteger(terms.rateBp) || terms.rateBp < 0 || terms.rateBp > 10000) {
    throw new RangeError("rate must be 0..100%");
  }
  const changes = [...(terms.rateChanges ?? [])].sort((a, b) => a.from.localeCompare(b.from));

  const instalments: Instalment[] = [];
  let balance = principalMinor;
  let rateBp = terms.rateBp;
  const firstPayment = levelPayment(principalMinor, rateBp, termMonths);
  let payment = firstPayment;
  let interestTotal = 0n;

  for (let n = 1; n <= termMonths && balance > 0n; n++) {
    const date = addMonths(startDate, n);
    // a rate change that has come into force: re-level the payment over what is left
    let changed = false;
    for (const c of changes) {
      if (c.from <= date && c.rateBp !== rateBp) {
        rateBp = c.rateBp;
        changed = true;
      }
    }
    if (changed) payment = levelPayment(balance, rateBp, termMonths - n + 1);

    const interest = rateBp <= 0 ? 0n : divRound(balance * monthlyRate(rateBp), SCALE);
    const last = n === termMonths;
    let principal = payment - interest;
    if (last || principal >= balance) principal = balance; // the final instalment clears the balance exactly
    if (principal < 0n) principal = 0n; // payment below interest: negative amortisation is not modelled
    const paid = principal + interest;
    balance -= principal;
    interestTotal += interest;
    instalments.push({
      n,
      date,
      paymentMinor: paid,
      interestMinor: interest,
      principalMinor: principal,
      balanceMinor: balance,
      rateBp,
    });
  }

  const totalPaid = instalments.reduce((s, i) => s + i.paymentMinor, 0n);
  return {
    instalments,
    firstPaymentMinor: firstPayment,
    totalInterestMinor: interestTotal,
    totalPaidMinor: totalPaid,
    payoffDate: instalments[instalments.length - 1]?.date ?? startDate,
  };
}
