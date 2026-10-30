import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectIntent } from "../src/agent/local-intent.js";

/** G-P1b: money typed or printed by a person is read by parseMinor (packages/core/src/money.ts) and nowhere else. */
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
  });

describe("one money reader", () => {
  it("no server or core code turns a number into minor units by multiplying a float by 100", () => {
    const roots = [join(__dirname, "../src"), join(__dirname, "../../../packages/core/src")];
    // allowed: display numbers that are already numbers (not text a person typed), and seed data
    const allowed = [/.test.ts$/, /demo-seed\.ts$/, /cells\.ts$/, /semantic\.ts$/, /classify\.ts$/];
    const hits = roots.flatMap(walk).flatMap((f) =>
      allowed.some((a) => a.test(f))
        ? []
        : readFileSync(f, "utf8").split("\n").flatMap((l, i) => (/BigInt\(\s*Math\.round\([^)]*\*\s*100\s*\)\)/.test(l) ? [`${f}:${i + 1}: ${l.trim()}`] : [])),
    );
    expect(hits).toEqual([]);
  });

  it("the assistant reads an amount in a sentence with the same reader as the importers", () => {
    expect(detectIntent("add 1,234.50 for groceries")).toMatchObject({ kind: "add", amountMinor: 123450n });
    expect(detectIntent("add 450 for coffee")).toMatchObject({ kind: "add", amountMinor: 45000n });
    expect(detectIntent("add 0.29 for a toffee")).toMatchObject({ kind: "add", amountMinor: 29n });
    // an amount the reader refuses is not turned into money
    expect(detectIntent("add 1,2,3 for tea")).not.toMatchObject({ kind: "add" });
  });
});
