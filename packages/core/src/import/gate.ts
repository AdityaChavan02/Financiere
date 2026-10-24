/**
 * The import gate: the one decision on whether a statement may be written. It is run by the server on every commit
 * (the browser is never trusted to say a statement adds up), and the browser runs the same function to show the
 * same answer before the button is pressed.
 *
 *   verified    the balance column was checked row by row, and the opening and closing balances the file states (if
 *               any) agree with it. Written, and recorded as verified.
 *   unverified  the file has no usable balance column (or only one balance), so nothing could be proved. Written, and
 *               labelled unverified everywhere it is shown. This is the honest answer, not a failure.
 *   broken      the balances do not add up. Never written. The first row that breaks the chain is named, so the
 *               person can look at it and the repair tools can offer fixes.
 */
import type { IsoDate } from "../dates.js";
import { type ImportRow, deriveOpening, verifyRunningBalance } from "../importing.js";
import { formatMoney, money } from "../money.js";

export interface StatedBalances {
  /** Opening balance the statement states in words, in the app's own sign (money owed is negative). */
  openingMinor?: bigint;
  /** Closing balance the statement states, in the app's own sign. */
  closingMinor?: bigint;
}

export type Proof =
  | {
      status: "verified";
      /** How many pairs of printed balances were checked against each other. */
      checked: number;
      openingMinor: bigint;
      closingMinor: bigint;
      periodFrom: IsoDate;
      periodTo: IsoDate;
    }
  | {
      status: "unverified";
      reason: "no-balance-column" | "too-few-balances";
      periodFrom: IsoDate | null;
      periodTo: IsoDate | null;
    }
  | {
      status: "broken";
      reason: "balance-chain" | "opening-mismatch" | "closing-mismatch";
      /** The file line where the break shows, or null when it is about the statement as a whole. */
      line: number | null;
      /** A plain sentence for the person. */
      message: string;
    };

const show = (v: bigint, currency: string) => formatMoney(money(v, currency));

export function gateStatement(
  rows: readonly ImportRow[],
  stated: StatedBalances = {},
  currency = "INR",
): Proof {
  const dates = rows.map((r) => r.date).sort();
  const periodFrom = dates[0] ?? null;
  const periodTo = dates[dates.length - 1] ?? null;
  const withBalance = rows.filter((r) => r.balanceMinor !== null);

  if (withBalance.length === 0)
    return { status: "unverified", reason: "no-balance-column", periodFrom, periodTo };
  if (withBalance.length < 2)
    return { status: "unverified", reason: "too-few-balances", periodFrom, periodTo };

  const chain = verifyRunningBalance(rows);
  if (!chain.ok)
    return {
      status: "broken",
      reason: "balance-chain",
      line: chain.firstBreakLine,
      message: chain.firstBreakLine
        ? `The balance column stops adding up at line ${chain.firstBreakLine}. This usually means money in and out are swapped, a row is missing, or a row is repeated. Check the column match, or let us find the break.`
        : "The balance column does not add up. Check the column match, or let us find the break.",
    };

  const opening = deriveOpening(rows);
  if (!opening.ok)
    return {
      status: "broken",
      reason: "balance-chain",
      line: withBalance[0]?.line ?? null,
      message: "The balance column does not add up in either direction. Check the column match.",
    };

  // the closing balance is the last printed balance in time order, in the app's own sign
  const chronological = opening.newestFirst ? [...withBalance].reverse() : withBalance;
  const last = chronological[chronological.length - 1] as ImportRow;
  const sign = opening.owedShownPositive ? -1n : 1n;
  const closingMinor = sign * (last.balanceMinor as bigint);

  if (stated.openingMinor !== undefined && stated.openingMinor !== opening.openingMinor)
    return {
      status: "broken",
      reason: "opening-mismatch",
      line: null,
      message: `The statement says it opens at ${show(stated.openingMinor, currency)}, but its rows put the opening balance at ${show(opening.openingMinor, currency)}. Check the opening balance and the column match.`,
    };
  if (stated.closingMinor !== undefined && stated.closingMinor !== closingMinor)
    return {
      status: "broken",
      reason: "closing-mismatch",
      line: last.line,
      message: `The statement says it closes at ${show(stated.closingMinor, currency)}, but its last row gives ${show(closingMinor, currency)}. Check the rows at the end of the statement.`,
    };

  return {
    status: "verified",
    checked: chain.checked,
    openingMinor: opening.openingMinor,
    closingMinor,
    periodFrom: periodFrom as IsoDate,
    periodTo: periodTo as IsoDate,
  };
}
