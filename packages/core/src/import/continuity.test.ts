import { describe, expect, it } from "vitest";
import { continuityMessage, type StatementSpan, statementContinuity } from "./continuity.js";

const span = (
  id: string,
  periodFrom: string | null,
  periodTo: string | null,
  opening: bigint | null,
  closing: bigint | null,
  verification: "verified" | "unverified" = "verified",
): StatementSpan => ({
  id,
  filename: `${id}.csv`,
  periodFrom,
  periodTo,
  verification,
  openingMinor: opening,
  closingMinor: closing,
});

describe("statementContinuity", () => {
  it("joins adjacent verified statements whose balances carry over, and proves the join", () => {
    const c = statementContinuity([
      span("apr", "2026-04-01", "2026-04-30", 1_000_000n, 1_200_000n),
      span("may", "2026-05-01", "2026-05-31", 1_200_000n, 1_350_000n),
    ]);
    expect(c.links).toEqual([{ kind: "joined", before: "apr", after: "may", proven: true }]);
    expect(c.coveredFrom).toBe("2026-04-01");
    expect(c.coveredTo).toBe("2026-05-31");
    expect(continuityMessage(c.links[0]!)).toBeNull();
  });

  it("names the missing days when a stretch is not covered by any statement", () => {
    const c = statementContinuity([
      span("apr", "2026-04-01", "2026-04-14", 1_000_000n, 1_100_000n),
      span("late", "2026-04-20", "2026-04-30", 1_100_000n, 1_200_000n),
    ]);
    expect(c.links).toEqual([
      { kind: "gap", before: "apr", after: "late", from: "2026-04-15", to: "2026-04-19", days: 5 },
    ]);
    expect(continuityMessage(c.links[0]!)).toContain("5 days from 2026-04-15 to 2026-04-19");
  });

  it("counts an overlap in days, so the person knows rows in both files are skipped, not doubled", () => {
    const c = statementContinuity([
      span("a", "2026-04-01", "2026-04-15", 1_000_000n, 1_100_000n),
      span("b", "2026-04-10", "2026-04-30", 1_050_000n, 1_200_000n),
    ]);
    expect(c.links).toEqual([{ kind: "overlap", before: "a", after: "b", days: 6 }]);
  });

  it("flags a balance that does not carry over between two verified statements", () => {
    const c = statementContinuity([
      span("apr", "2026-04-01", "2026-04-30", 1_000_000n, 1_200_000n),
      span("may", "2026-05-01", "2026-05-31", 1_250_000n, 1_350_000n),
    ]);
    expect(c.links).toEqual([
      { kind: "balance-break", before: "apr", after: "may", expectedMinor: 1_200_000n, statedMinor: 1_250_000n },
    ]);
    expect(continuityMessage(c.links[0]!)).toMatch(/does not carry over/);
  });

  it("does not claim a proven join when one side is unverified: it is placed by its dates only", () => {
    const c = statementContinuity([
      span("apr", "2026-04-01", "2026-04-30", null, null, "unverified"),
      span("may", "2026-05-01", "2026-05-31", 1_200_000n, 1_350_000n),
    ]);
    expect(c.links).toEqual([{ kind: "joined", before: "apr", after: "may", proven: false }]);
  });

  it("puts statements in time order whatever order they were imported in, and lists the ones with no period separately", () => {
    const c = statementContinuity([
      span("may", "2026-05-01", "2026-05-31", 1_200_000n, 1_350_000n),
      span("unreadable", null, null, null, null, "unverified"),
      span("apr", "2026-04-01", "2026-04-30", 1_000_000n, 1_200_000n),
    ]);
    expect(c.links.map((l) => [l.kind, l.before, l.after])).toEqual([["joined", "apr", "may"]]);
    expect(c.unplaced).toEqual(["unreadable"]);
  });
});
