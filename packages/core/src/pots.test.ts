import { describe, expect, it } from "vitest";
import { potStatus, rankByEffort } from "./pots.js";

const today = "2026-10-15";

describe("potStatus", () => {
  it("is done when the target is met", () => {
    const s = potStatus(
      { targetMinor: 100000n, savedMinor: 100000n, targetDate: "2027-01-01", addedLast90Minor: 0n },
      today,
    );
    expect(s.state).toBe("done");
    expect(s.percent).toBe(100);
  });

  it("asks for the monthly amount that finishes on time, rounded up", () => {
    // 1,000.00 more in about 3 months (90 days)
    const s = potStatus(
      { targetMinor: 100000n, savedMinor: 0n, targetDate: "2027-01-13", addedLast90Minor: 0n },
      today,
    );
    expect(s.daysLeft).toBe(90);
    expect(s.neededPerMonthMinor).toBe(33334n);
    expect(s.state).toBe("behind");
    expect(s.extraPerMonthMinor).toBe(33334n);
  });

  it("is on track when the recent pace covers the need", () => {
    const s = potStatus(
      { targetMinor: 100000n, savedMinor: 40000n, targetDate: "2027-01-13", addedLast90Minor: 90000n },
      today,
    );
    expect(s.pacePerMonthMinor).toBe(30000n);
    expect(s.neededPerMonthMinor).toBe(20000n);
    expect(s.state).toBe("on_track");
    expect(s.extraPerMonthMinor).toBe(0n);
  });

  it("is overdue after its date and asks for all that remains", () => {
    const s = potStatus(
      { targetMinor: 100000n, savedMinor: 20000n, targetDate: "2026-10-01", addedLast90Minor: 0n },
      today,
    );
    expect(s.state).toBe("overdue");
    expect(s.extraPerMonthMinor).toBe(80000n);
  });

  it("handles no date and nothing yet", () => {
    expect(
      potStatus({ targetMinor: 5000n, savedMinor: 0n, targetDate: null, addedLast90Minor: 0n }, today).state,
    ).toBe("not_started");
    expect(
      potStatus({ targetMinor: 5000n, savedMinor: 100n, targetDate: null, addedLast90Minor: 0n }, today)
        .state,
    ).toBe("no_date");
  });

  it("ranks overdue first, then the biggest gap, done last", () => {
    const mk = (id: string, saved: bigint, date: string | null, added: bigint) => ({
      id,
      status: potStatus(
        { targetMinor: 100000n, savedMinor: saved, targetDate: date, addedLast90Minor: added },
        today,
      ),
    });
    const ranked = rankByEffort([
      mk("done", 100000n, null, 0n),
      mk("fine", 40000n, "2027-01-13", 90000n),
      mk("late", 0n, "2026-09-01", 0n),
      mk("behind", 0n, "2027-01-13", 0n),
    ]);
    expect(ranked.map((r) => r.id)).toEqual(["late", "behind", "fine", "done"]);
  });
});
