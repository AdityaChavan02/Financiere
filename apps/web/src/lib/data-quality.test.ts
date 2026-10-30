import { describe, expect, it } from "vitest";
import { qualityNotes } from "./data-quality";

const ok = { uncategorisedShare: 0.05, uncategorisedCount: 3, uncountedForeign: 0, lastTransactionDate: "2026-10-28" };

describe("when the books may be incomplete", () => {
  it("says nothing when they look complete, or when the server sent nothing", () => {
    expect(qualityNotes(ok, "2026-10-30")).toEqual([]);
    expect(qualityNotes(undefined, "2026-10-30")).toEqual([]);
  });

  it("names payments left out for want of an exchange rate, most serious first", () => {
    const n = qualityNotes({ ...ok, uncountedForeign: 2, uncategorisedShare: 0.4, uncategorisedCount: 12 }, "2026-10-30");
    expect(n.map((x) => x.id)).toEqual(["foreign", "unsorted"]);
    expect(n[0]?.text).toMatch(/2 payments are in another currency/);
    expect(qualityNotes({ ...ok, uncountedForeign: 1 }, "2026-10-30")[0]?.text).toMatch(/1 payment is in another currency/);
  });

  it("does not nag about a few unsorted lines, only about a large share", () => {
    expect(qualityNotes({ ...ok, uncategorisedShare: 0.6, uncategorisedCount: 3 }, "2026-10-30")).toEqual([]);
    expect(qualityNotes({ ...ok, uncategorisedShare: 0.1, uncategorisedCount: 50 }, "2026-10-30")).toEqual([]);
  });

  it("says when the newest transaction is old, with the date as DD/MM/YYYY", () => {
    const n = qualityNotes({ ...ok, lastTransactionDate: "2026-09-01" }, "2026-10-30");
    expect(n).toHaveLength(1);
    expect(n[0]?.text).toContain("01/09/2026");
  });
});
