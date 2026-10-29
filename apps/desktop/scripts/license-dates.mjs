/**
 * The end day of a licence, kept apart from the issuing script so it can be tested on its own.
 *   until   an explicit "YYYY-MM-DD", which must be a real calendar day
 *   months  a whole number of calendar months from `today`
 * Both absent: undefined, a licence with no end date.
 */
export function endDay(today, months, until) {
  if (until !== undefined) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(until);
    const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== until)
      throw new Error("--until must be a real date, YYYY-MM-DD");
    return until;
  }
  if (months === undefined) return undefined;
  if (!/^[1-9]\d{0,2}$/.test(months)) throw new Error("--months must be a whole number of months, 1 or more");
  const t = new Date(today);
  const target = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + Number(months), 1));
  // the same day of the month, or the last day of a shorter month (31 Aug + 6 months ends 28 Feb, not 3 March)
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(t.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
}

/** A seat count: a whole number from 1 to 999, or an error. */
export function seatCount(seats) {
  if (seats === undefined) return undefined;
  if (!/^[1-9]\d{0,2}$/.test(seats)) throw new Error("--seats must be a whole number, 1 or more");
  return Number(seats);
}
