/**
 * Continuity across imports (plan v3, A2). Each statement covers a period and, when verified, states its own opening
 * and closing balance. Put the statements of one account in time order and the chain shows what a per-file check
 * cannot: a missing stretch of days, two statements that overlap, or a statement whose opening balance is not the
 * previous statement's closing balance.
 *
 * This compares the banks' own numbers (statement to statement), so manual entries made between two imports do not
 * create a false break.
 */
import { addDays, type IsoDate } from "../dates.js";
import { formatMoney, money } from "../money.js";

export interface StatementSpan {
  id: string;
  filename: string;
  periodFrom: IsoDate | null;
  periodTo: IsoDate | null;
  verification: "verified" | "unverified";
  openingMinor: bigint | null;
  closingMinor: bigint | null;
}

export type Link =
  | {
      kind: "joined";
      before: string;
      after: string;
      /** True when both statements were verified and their balances carry over. */
      proven: boolean;
    }
  | { kind: "gap"; before: string; after: string; from: IsoDate; to: IsoDate; days: number }
  | { kind: "overlap"; before: string; after: string; days: number }
  | { kind: "balance-break"; before: string; after: string; expectedMinor: bigint; statedMinor: bigint };

export interface Continuity {
  links: Link[];
  /** Statements that have no period (nothing was readable): they cannot be placed in the chain. */
  unplaced: string[];
  coveredFrom: IsoDate | null;
  coveredTo: IsoDate | null;
}

const DAY = 86_400_000;
const dayNumber = (d: IsoDate) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);

export function statementContinuity(spans: readonly StatementSpan[]): Continuity {
  const placeable = spans
    .filter((s): s is StatementSpan & { periodFrom: IsoDate; periodTo: IsoDate } =>
      s.periodFrom !== null && s.periodTo !== null,
    )
    .sort((a, b) => (a.periodFrom === b.periodFrom ? (a.periodTo < b.periodTo ? -1 : 1) : a.periodFrom < b.periodFrom ? -1 : 1));
  const unplaced = spans.filter((s) => s.periodFrom === null || s.periodTo === null).map((s) => s.id);

  const links: Link[] = [];
  for (let i = 1; i < placeable.length; i++) {
    const before = placeable[i - 1] as (typeof placeable)[number];
    const after = placeable[i] as (typeof placeable)[number];
    const nextDay = addDays(before.periodTo, 1);
    if (after.periodFrom > nextDay) {
      links.push({
        kind: "gap",
        before: before.id,
        after: after.id,
        from: nextDay,
        to: addDays(after.periodFrom, -1),
        days: dayNumber(after.periodFrom) - dayNumber(nextDay),
      });
    } else if (after.periodFrom <= before.periodTo) {
      links.push({
        kind: "overlap",
        before: before.id,
        after: after.id,
        days: dayNumber(before.periodTo) - dayNumber(after.periodFrom) + 1,
      });
    } else {
      const proven =
        before.verification === "verified" &&
        after.verification === "verified" &&
        before.closingMinor !== null &&
        after.openingMinor !== null;
      if (proven && before.closingMinor !== after.openingMinor) {
        links.push({
          kind: "balance-break",
          before: before.id,
          after: after.id,
          expectedMinor: before.closingMinor as bigint,
          statedMinor: after.openingMinor as bigint,
        });
      } else links.push({ kind: "joined", before: before.id, after: after.id, proven });
    }
  }

  return {
    links,
    unplaced,
    coveredFrom: placeable[0]?.periodFrom ?? null,
    coveredTo: placeable.reduce<IsoDate | null>((latest, s) => (latest === null || s.periodTo > latest ? s.periodTo : latest), null),
  };
}

/** The sentence a person reads for a link that is not a clean join. Null for a clean, proven join. */
export function continuityMessage(link: Link, currency = "INR"): string | null {
  switch (link.kind) {
    case "joined":
      return link.proven ? null : "These two statements sit side by side, but their balances cannot be checked against each other.";
    case "gap":
      return `Nothing covers ${link.days} day${link.days === 1 ? "" : "s"} from ${link.from} to ${link.to}. Import the statement for those days, or confirm they were quiet.`;
    case "overlap":
      return `These statements overlap for ${link.days} day${link.days === 1 ? "" : "s"}. Rows that appear in both are skipped on import, so nothing is counted twice.`;
    case "balance-break":
      return `The balance does not carry over: the earlier statement closes at ${formatMoney(money(link.expectedMinor, currency))} and the later one opens at ${formatMoney(money(link.statedMinor, currency))}. A statement may be missing, or one of them is wrong.`;
  }
}
