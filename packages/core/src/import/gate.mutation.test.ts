import { describe, expect, it } from "vitest";
import type { ImportRow } from "../importing.js";
import { gateStatement } from "./gate.js";

/**
 * Mutation tests for the import gate (G-P1b, A8). A statement that adds up is changed in exactly one way that a typing slip, a
 * bad column match or a damaged file could cause; the gate must stop calling it verified in every case. A gate that passes one
 * of these would let a wrong statement be written. Statements are generated from a seed, so a failure can be replayed.
 */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Statement {
  rows: ImportRow[];
  openingMinor: bigint;
  closingMinor: bigint;
}

/** twelve rows on consecutive days, distinct non-zero amounts, balances printed after each row */
function statement(seed: number): Statement {
  const r = rng(seed);
  const openingMinor = BigInt(Math.floor(r() * 5_000_000) + 2_000_000);
  let balance = openingMinor;
  const used = new Set<bigint>();
  const rows: ImportRow[] = [];
  for (let i = 0; i < 12; i++) {
    let amount = 0n;
    while (amount === 0n || used.has(amount)) amount = BigInt(Math.floor((r() - 0.45) * 400_000));
    used.add(amount);
    balance += amount;
    rows.push({ line: i + 2, date: `2026-04-${String(i + 1).padStart(2, "0")}`, description: `row ${i}`, reference: "", amountMinor: amount, balanceMinor: balance });
  }
  return { rows, openingMinor, closingMinor: balance };
}

const verified = (s: Statement, rows: ImportRow[] = s.rows) =>
  gateStatement(rows, { openingMinor: s.openingMinor, closingMinor: s.closingMinor }).status === "verified";

const mutations: { name: string; apply: (rows: ImportRow[], i: number) => ImportRow[] | null }[] = [
  { name: "an amount is one paisa off", apply: (rows, i) => rows.map((x, k) => (k === i ? { ...x, amountMinor: x.amountMinor + 1n } : x)) },
  { name: "an amount has its sign flipped", apply: (rows, i) => rows.map((x, k) => (k === i ? { ...x, amountMinor: -x.amountMinor } : x)) },
  { name: "an amount is ten times too big (a decimal point slipped)", apply: (rows, i) => rows.map((x, k) => (k === i ? { ...x, amountMinor: x.amountMinor * 10n } : x)) },
  { name: "a printed balance is one paisa off", apply: (rows, i) => rows.map((x, k) => (k === i ? { ...x, balanceMinor: (x.balanceMinor as bigint) + 1n } : x)) },
  { name: "a row is missing", apply: (rows, i) => rows.filter((_, k) => k !== i) },
  { name: "a row is repeated", apply: (rows, i) => [...rows.slice(0, i + 1), { ...(rows[i] as ImportRow), line: 99 }, ...rows.slice(i + 1)] },
  {
    name: "two neighbouring rows swap amounts",
    apply: (rows, i) => {
      const a = rows[i];
      const b = rows[i + 1];
      if (!a || !b) return null;
      return rows.map((x, k) => (k === i ? { ...x, amountMinor: b.amountMinor } : k === i + 1 ? { ...x, amountMinor: a.amountMinor } : x));
    },
  },
  {
    name: "money in and out are swapped on every row (a wrong column match)",
    apply: (rows, i) => (i === 0 ? rows.map((x) => ({ ...x, amountMinor: -x.amountMinor })) : null),
  },
];

describe("the gate refuses a statement changed in one way, wherever the change is", () => {
  it("starts from statements it verifies", () => {
    for (let seed = 1; seed <= 20; seed++) expect(verified(statement(seed))).toBe(true);
  });

  for (const m of mutations) {
    it(`never verifies a statement where ${m.name}`, () => {
      let tried = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const s = statement(seed);
        for (let i = 0; i < s.rows.length; i++) {
          const rows = m.apply(s.rows, i);
          if (!rows) continue;
          tried++;
          expect(verified(s, rows), `${m.name}, seed ${seed}, row ${i}`).toBe(false);
        }
      }
      expect(tried).toBeGreaterThan(0);
    });
  }
});
