import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// the generator is plain ESM at the repo root
import { CREDITS_TS_PATH, NOTICE_PATH, loadCredits, renderCreditsTs, renderNotice, type Credit } from "../../../tools/licences/notice.mjs";

const LICENCES = join(__dirname, "..", "..", "..", "docs", "third-party", "LICENCES.md");

/** The rows of every licence table: the item (first cell) and the status (fourth cell). */
function licenceRows(): { item: string; status: string }[] {
  return readFileSync(LICENCES, "utf8")
    .split("\n")
    .filter((l) => l.startsWith("|") && !/^\|[-\s|]+\|$/.test(l) && !/^\| Item \|/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()))
    .filter((cells) => cells.length >= 4)
    .map((cells) => ({ item: (cells[0] as string).replace(/`/g, ""), status: (cells[3] as string).replace(/\*/g, "") }));
}

// a row that is shipped, in the code, or used as training data must be credited
const NEEDS_CREDIT = /^(in product|in code|training data)/;

describe("every component that ships or is trained on is credited", () => {
  const rows = licenceRows();
  const credits = loadCredits();

  it("reads the licence log", () => {
    expect(rows.length).toBeGreaterThan(40);
  });

  it("every row marked in product, in code or training data has a credit", () => {
    const needed = rows.filter((r) => NEEDS_CREDIT.test(r.status));
    expect(needed.length).toBeGreaterThan(10);
    const missing = needed.filter((r) => !credits.some((c) => r.item.startsWith(c.match))).map((r) => r.item);
    expect(missing).toEqual([]);
  });

  it("every credit matches a row in the licence log (no orphan credits)", () => {
    const orphans = credits.filter((c) => !rows.some((r) => r.item.startsWith(c.match))).map((c) => c.match);
    expect(orphans).toEqual([]);
  });

  it("no credited licence is copyleft, non-commercial, share-alike or unknown", () => {
    const bad = credits.filter((c: Credit) => /GPL|LGPL|AGPL|NC|SA|unknown|research/i.test(c.licence)).map((c: Credit) => `${c.name}: ${c.licence}`);
    expect(bad).toEqual([]);
  });

  it("every credit has a name, a licence and a credit line", () => {
    for (const c of credits) {
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.licence.length).toBeGreaterThan(0);
      expect(c.credit.length).toBeGreaterThan(20);
    }
  });
});

describe("the notice and the Credits screen data are the generator's output", () => {
  it("NOTICE.txt matches the credits file", () => {
    expect(existsSync(NOTICE_PATH)).toBe(true);
    expect(readFileSync(NOTICE_PATH, "utf8")).toBe(renderNotice(loadCredits()));
  });

  it("credits-data.ts matches the credits file", () => {
    expect(existsSync(CREDITS_TS_PATH)).toBe(true);
    expect(readFileSync(CREDITS_TS_PATH, "utf8")).toBe(renderCreditsTs(loadCredits()));
  });
});
