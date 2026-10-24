/**
 * Robustness by generation. Seeded random ledgers (ties on one day, zero amounts, lakh-sized sums, overdrafts, card
 * balances that show money owed) are rendered into many bank-style layouts with all the noise real files carry. The
 * reader must give back exactly the ledger it was built from, and prove it adds up. Then each ledger is damaged on
 * purpose (a dropped row, a flipped sign, a duplicated row, debit and credit swapped) and the break must be found
 * and explained. The generator is in importing.generator.ts.
 */
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

import {
  chance,
  int,
  type Ledger,
  type LRow,
  makeLedger,
  pick,
  type R,
  randomStyle,
  render,
  rng,
  type Style,
} from "./importing.generator.js";
import { analyzeStatement, type Table } from "./index.js";

interface Case {
  seed: number;
  style: Style;
  ledger: Ledger;
}

function recover(c: Case) {
  const rendered = render(c.ledger, c.style, rng(c.seed ^ 0x9e3779b9));
  const hint = c.ledger.kind === "card" && c.style.amount === "signed" ? { accountKind: "credit_card" } : {};
  return { rendered, analysis: analyzeStatement(rendered.table, hint) };
}

function describeCase(c: Case) {
  const s = c.style;
  return `seed ${c.seed}: ${c.ledger.kind} ${s.amount}/${s.num}/${s.date}/${s.header}${s.newestFirst ? "/newest" : ""}${s.wrap ? "/wrap" : ""}${s.repeatHeader ? "/pages" : ""}`;
}

function mismatch(c: Case, withBalance: boolean): string | null {
  const { analysis } = recover(c);
  const got = analysis.chronological;
  const want = c.ledger.rows;
  if (got.length !== want.length)
    return `${describeCase(c)}: ${got.length} rows read, ${want.length} expected; issues ${analysis.issues.map((i) => i.kind).join(",")}`;
  for (let i = 0; i < want.length; i++) {
    const g = got[i];
    const w = want[i] as LRow;
    if (
      !g ||
      g.date !== w.date ||
      g.amountMinor !== w.amount ||
      g.description.replace(/\s+/g, " ") !== w.desc
    )
      return `${describeCase(c)}: row ${i} was ${g?.date} ${g?.amountMinor} "${g?.description}", expected ${w.date} ${w.amount} "${w.desc}"`;
  }
  const rec = analysis.reconciliation;
  if (withBalance) {
    if (rec.status !== "verified")
      return `${describeCase(c)}: reconciliation ${rec.status} ${JSON.stringify((rec as { diagnoses?: unknown }).diagnoses?.valueOf(), (_, v) => (typeof v === "bigint" ? String(v) : v))}`;
    if (rec.openingMinor !== c.ledger.opening)
      return `${describeCase(c)}: opening ${rec.openingMinor}, expected ${c.ledger.opening}`;
    const closing = c.ledger.rows.reduce((s, x) => s + x.amount, c.ledger.opening);
    if (rec.closingMinor !== closing)
      return `${describeCase(c)}: closing ${rec.closingMinor}, expected ${closing}`;
    if (!analysis.canCommit)
      return `${describeCase(c)}: verified but cannot commit; issues ${analysis.issues.map((i) => i.kind).join(",")}`;
  } else if (rec.status !== "unverified") return `${describeCase(c)}: expected unverified, got ${rec.status}`;
  return null;
}

function cases(
  seedBase: number,
  count: number,
  over: (r: R) => Partial<Style>,
  kind?: "bank" | "card",
): Case[] {
  const out: Case[] = [];
  for (let i = 0; i < count; i++) {
    const seed = seedBase + i;
    const r = rng(seed);
    const k = kind ?? (chance(r, 0.2) ? "card" : "bank");
    const ledger = makeLedger(
      r,
      k,
      i % 25 === 0 ? int(r, 150, 400) : int(r, 12, 70),
      k === "bank" && chance(r, 0.15),
    );
    out.push({ seed, style: randomStyle(r, over(r)), ledger });
  }
  return out;
}

function failures(cs: Case[], withBalance = true): string[] {
  const out: string[] = [];
  for (const c of cs) {
    const m = mismatch(c, withBalance);
    if (m) out.push(m);
  }
  return out;
}

describe("recovering a generated ledger exactly from many layouts", () => {
  it("bank statements in every amount layout, header style, date style and noise (500 cases)", () => {
    const f = failures(cases(1000, 500, () => ({}), "bank"));
    expect(f.slice(0, 8)).toEqual([]);
  });

  it("credit card statements that show money owed, purchases positive and payments tagged or signed (200 cases)", () => {
    const f = failures(cases(5000, 200, () => ({ amount: "suffix" }), "card"));
    expect(f.slice(0, 8)).toEqual([]);
  });

  it("card statements in the other amount layouts, with the account kind known (150 cases)", () => {
    const f = failures(
      cases(
        7000,
        150,
        (r) => ({
          amount: pick(r, ["split", "signed"] as const),
          header: pick(r, ["bank", "generic", "none"] as const),
        }),
        "card",
      ),
    );
    expect(f.slice(0, 8)).toEqual([]);
  });

  it("rows on one day listed in an order their balances contradict are put right (120 cases)", () => {
    const f = failures(cases(9000, 120, () => ({ shuffleWithinDay: true, newestFirst: false }), "bank"));
    expect(f.slice(0, 8)).toEqual([]);
  });

  it("without a balance column the rows still come out exactly, and the statement is called unproven (150 cases)", () => {
    const f = failures(
      cases(
        11000,
        150,
        (r) => ({
          balance: false,
          openingRow: false,
          amount: pick(r, ["split", "signed", "flag-drcr", "flag-type", "suffix"] as const),
          header: pick(r, ["bank", "generic"] as const),
          footer: false,
        }),
        "bank",
      ),
      false,
    );
    expect(f.slice(0, 8)).toEqual([]);
  });
});

// ------------------------------------------------------------------ damage
function corrupt(
  c: Case,
  kind: "drop" | "flip" | "duplicate" | "swap",
  r: R,
): { table: Table; at: number; amount: bigint } | null {
  const { rendered } = recover(c);
  const t = rendered.table.map((x) => [...x]);
  const idxs = c.ledger.rows
    .map((_, i) => i)
    .filter((i) => i >= 2 && i < c.ledger.rows.length - 2 && (c.ledger.rows[i] as LRow).amount !== 0n);
  if (idxs.length === 0) return null;
  const i = pick(r, idxs);
  const row = c.ledger.rows[i] as LRow;
  const line = rendered.lines[i] as number;
  const { debit, credit, amount, flag } = rendered.cols;
  if (kind === "drop") {
    t.splice(line - 1, 1);
    return { table: t, at: line, amount: row.amount };
  }
  if (kind === "duplicate") {
    t.splice(line, 0, [...(t[line - 1] as (string | number)[])]);
    return { table: t, at: line + 1, amount: row.amount };
  }
  if (kind === "flip") {
    const cells = t[line - 1] as (string | number)[];
    if (debit !== undefined && credit !== undefined)
      [cells[debit], cells[credit]] = [cells[credit] as never, cells[debit] as never];
    else if (flag !== undefined) {
      const f = String(cells[flag]);
      const [dr, cr] = ["Dr", "DEBIT", "W"].includes(f)
        ? [f, f === "Dr" ? "Cr" : f === "DEBIT" ? "CREDIT" : "D"]
        : [f === "Cr" ? "Dr" : f === "CREDIT" ? "DEBIT" : "W", f];
      cells[flag] = ["Dr", "DEBIT", "W"].includes(f) ? cr : dr;
    } else if (amount !== undefined) {
      const v = String(cells[amount]);
      cells[amount] = / Dr$/.test(v)
        ? v.replace(/ Dr$/, " Cr")
        : / Cr$/.test(v)
          ? v.replace(/ Cr$/, " Dr")
          : typeof cells[amount] === "number"
            ? -(cells[amount] as number)
            : v.startsWith("-")
              ? v.slice(1)
              : `-${v}`;
    }
    return { table: t, at: line, amount: row.amount };
  }
  // swap debit and credit for every row: the same column data under the wrong headings
  if (debit !== undefined && credit !== undefined) {
    for (const line of rendered.lines) {
      const cells = t[line - 1] as (string | number)[]; // data rows only: the headings stay where they were
      [cells[debit], cells[credit]] = [cells[credit] as never, cells[debit] as never];
    }
    return { table: t, at: 0, amount: 0n };
  }
  return null;
}

function broken(c: Case, kind: "drop" | "flip" | "duplicate" | "swap", seed: number) {
  const damaged = corrupt(c, kind, rng(seed));
  if (!damaged) return null;
  const hint = c.ledger.kind === "card" && c.style.amount === "signed" ? { accountKind: "credit_card" } : {};
  const a = analyzeStatement(damaged.table, hint);
  return { a, damaged };
}

describe("damaged statements are caught and the cause is named", () => {
  const base = (seed: number, over: Partial<Style>) =>
    cases(
      seed,
      120,
      () => ({ balance: true, openingRow: false, footer: false, shuffleWithinDay: false, ...over }),
      "bank",
    );

  it("a dropped row: refused, and the missing amount is named (120 cases)", () => {
    const bad: string[] = [];
    for (const c of base(20000, { amount: "split" })) {
      const x = broken(c, "drop", c.seed);
      if (!x) continue;
      const rec = x.a.reconciliation;
      const d = rec.status === "broken" ? rec.diagnoses.find((y) => y.kind === "missing-row") : undefined;
      const s = d?.suggestion;
      if (x.a.canCommit || !d || !s || s.action !== "insert-row" || s.amountMinor !== x.damaged.amount)
        bad.push(
          `${describeCase(c)}: ${rec.status} ${d ? JSON.stringify(s, (_, v) => (typeof v === "bigint" ? String(v) : v)) : "no missing-row diagnosis"} (dropped ${x.damaged.amount})`,
        );
    }
    expect(bad.slice(0, 6)).toEqual([]);
  });

  it("a flipped sign: refused, and the row is named (120 cases)", () => {
    const bad: string[] = [];
    for (const c of base(30000, { amount: "split" })) {
      const x = broken(c, "flip", c.seed);
      if (!x) continue;
      const rec = x.a.reconciliation;
      const d = rec.status === "broken" ? rec.diagnoses[0] : undefined;
      if (x.a.canCommit || d?.kind !== "sign-flipped" || d.line !== x.damaged.at)
        bad.push(
          `${describeCase(c)}: ${rec.status} ${d?.kind} line ${d?.line}, expected sign-flipped at ${x.damaged.at}`,
        );
    }
    expect(bad.slice(0, 6)).toEqual([]);
  });

  it("a flipped sign in the other amount layouts is also refused (120 cases)", () => {
    const bad: string[] = [];
    for (const c of base(35000, { amount: "signed" }).concat(base(36000, { amount: "flag-drcr" }))) {
      const x = broken(c, "flip", c.seed);
      if (!x) continue;
      if (x.a.canCommit || x.a.reconciliation.status !== "broken")
        bad.push(`${describeCase(c)}: imported a statement with a flipped sign`);
    }
    expect(bad.slice(0, 6)).toEqual([]);
  });

  it("a duplicated row: refused, and the repeat is named (120 cases)", () => {
    const bad: string[] = [];
    for (const c of base(40000, {})) {
      const x = broken(c, "duplicate", c.seed);
      if (!x) continue;
      const rec = x.a.reconciliation;
      const d = rec.status === "broken" ? rec.diagnoses.find((y) => y.kind === "extra-row") : undefined;
      if (x.a.canCommit || !d)
        bad.push(
          `${describeCase(c)}: ${rec.status} ${rec.status === "broken" ? rec.diagnoses.map((y) => y.kind).join(",") : ""}`,
        );
    }
    expect(bad.slice(0, 6)).toEqual([]);
  });

  it("debit and credit swapped for the whole statement is refused and named (80 cases)", () => {
    const bad: string[] = [];
    for (const c of base(50000, { amount: "split", header: "bank" }).slice(0, 80)) {
      const x = broken(c, "swap", c.seed);
      if (!x) continue;
      // a statement that only ever moves one way has one empty column; swapped, it is indistinguishable from a
      // statement whose single column is simply labelled the other way, and the narrations settle it
      const { debit, credit } = recover(c).rendered.cols;
      const used = (col: number | undefined) =>
        x.damaged.table.slice(1).some((r) => String(r[col as number] ?? "") !== "");
      if (!used(debit) || !used(credit)) continue;
      const rec = x.a.reconciliation;
      const named = rec.status === "broken" && rec.diagnoses.some((y) => y.kind === "swapped-columns");
      if (x.a.canCommit || !named)
        bad.push(`${describeCase(c)}: ${rec.status}, swap ${named ? "named" : "not named"}`);
    }
    expect(bad.slice(0, 6)).toEqual([]);
  });
});
