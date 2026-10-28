/**
 * A generator of statements: seeded random ledgers rendered into many bank-style layouts with the noise real files
 * carry. Used by the robustness suite and handy for debugging a single seed. Test support only; not part of the library.
 */
import type { Table } from "./importing.js";

// ------------------------------------------------------------------ randomness
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export type R = () => number;
export const int = (r: R, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
export const pick = <T>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
export const chance = (r: R, p: number) => r() < p;

// ------------------------------------------------------------------ ledgers
export interface LRow {
  date: string;
  desc: string;
  /** Money in positive, the app's way. */
  amount: bigint;
}
export interface Ledger {
  kind: "bank" | "card";
  /** The balance before the first row, in the app's terms (money owed is negative). */
  opening: bigint;
  rows: LRow[];
}

const OUT = [
  "UPI-SWIGGY-{n}",
  "UPI-ZOMATO-ORDER-{n}",
  "ATM WDL {city}",
  "BESCOM BILL PAYMENT {n}",
  "RENT FOR {month}",
  "POS AMAZON {n}",
  "EMI LOAN {n}",
  "AIRTEL RECHARGE {n}",
  "NETFLIX SUBSCRIPTION",
  "PHARMACY {city}",
  "DMART GROCERY {n}",
  "INSURANCE PREMIUM {n}",
];
const IN = [
  "SALARY {month}",
  "INTEREST CREDIT",
  "UPI-REFUND-{n}",
  "NEFT CR-ACME {n}",
  "CASHBACK {n}",
  "CASH DEPOSIT {n}",
];
const CARD_IN = ["PAYMENT RECEIVED THANK YOU", "REFUND AMAZON {n}", "CASHBACK {n}"];
const CITY = ["PUNE", "MUMBAI", "BANGALORE", "CHENNAI", "DELHI"];
const MONTH = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN"];

function describe_(r: R, pool: readonly string[]): string {
  return pick(r, pool)
    .replace("{n}", String(int(r, 1000, 99999)))
    .replace("{city}", pick(r, CITY))
    .replace("{month}", pick(r, MONTH));
}

export function makeLedger(r: R, kind: "bank" | "card", count: number, overdraft: boolean): Ledger {
  let date = `2025-${String(int(r, 4, 8)).padStart(2, "0")}-${String(int(r, 1, 20)).padStart(2, "0")}`;
  const rows: LRow[] = [];
  const opening =
    kind === "bank"
      ? BigInt(overdraft ? int(r, 500, 3000) : int(r, 5000, 500000)) * 100n
      : -BigInt(int(r, 0, 50000)) * 100n;
  for (let i = 0; i < count; i++) {
    if (i > 0 && !chance(r, 0.4)) date = addDay(date, int(r, 1, 3));
    const inflow = chance(r, kind === "bank" ? 0.25 : 0.1);
    const big = chance(r, 0.08);
    const rupees = big ? int(r, 20000, 200000) : int(r, 20, overdraft ? 4000 : 15000);
    const paise = chance(r, 0.5) ? 0 : int(r, 1, 99);
    let mag = BigInt(rupees) * 100n + BigInt(paise);
    if (chance(r, 0.01)) mag = 0n;
    const desc = describe_(r, inflow ? (kind === "bank" ? IN : CARD_IN) : OUT);
    const prev = rows[rows.length - 1];
    if (prev && chance(r, 0.05)) {
      rows.push({ ...prev }); // two identical purchases on one day
      continue;
    }
    rows.push({ date, desc, amount: inflow ? mag : -mag });
  }
  return { kind, opening, rows };
}

function addDay(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

// ------------------------------------------------------------------ rendering
type AmountStyle = "split" | "signed" | "flag-drcr" | "flag-type" | "flag-wd" | "suffix";
type NumStyle = "plain" | "intl" | "lakh" | "rupee" | "number";
type DateStyle = "dmy-slash" | "dmy-dash-yy" | "dd-MMM-yyyy" | "d MMM yyyy" | "iso" | "serial" | "dmy-dot";
type HeaderStyle = "bank" | "generic" | "obscure" | "hindi" | "none";

export interface Style {
  amount: AmountStyle;
  num: NumStyle;
  date: DateStyle;
  header: HeaderStyle;
  newestFirst: boolean;
  balance: boolean;
  balanceTags: boolean;
  serialCol: boolean;
  valueDateCol: boolean;
  refCol: boolean;
  branchCol: boolean;
  creditFirst: boolean;
  banner: number;
  wrap: boolean;
  repeatHeader: boolean;
  footer: boolean;
  /** a row of stars under the header, as some banks print to mask a divider */
  maskedRow: boolean;
  /** a STATEMENT SUMMARY block at the end: totals under labels on the row above, and Dr/Cr counts */
  summaryBlock: boolean;
  /** a row of column numbers (1, 2, 3 ...) under the header */
  colNumbers: boolean;
  /** page furniture in the middle of the table: a generated-on line, a branch address with a PIN code */
  pageFurniture: boolean;
  openingRow: boolean;
  blanks: boolean;
  shuffleWithinDay: boolean;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function group(digits: string, lakh: boolean): string {
  if (digits.length <= 3) return digits;
  const tail = digits.slice(-3);
  let head = digits.slice(0, -3);
  const parts: string[] = [];
  const size = lakh ? 2 : 3;
  while (head.length > size) {
    parts.unshift(head.slice(-size));
    head = head.slice(0, -size);
  }
  parts.unshift(head);
  return `${parts.join(",")},${tail}`;
}

function num(v: bigint, style: NumStyle): string | number {
  const neg = v < 0n;
  const m = neg ? -v : v;
  const whole = (m / 100n).toString();
  const frac = (m % 100n).toString().padStart(2, "0");
  if (style === "number") return Number(v) / 100;
  const body =
    style === "plain" ? `${whole}.${frac}` : `${group(whole, style === "lakh" || style === "rupee")}.${frac}`;
  return `${neg ? "-" : ""}${style === "rupee" ? "₹" : ""}${body}`;
}

function fmtDate(iso: string, s: DateStyle): string | number {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  switch (s) {
    case "dmy-slash":
      return `${dd}/${mm}/${y}`;
    case "dmy-dash-yy":
      return `${dd}-${mm}-${String(y).slice(2)}`;
    case "dd-MMM-yyyy":
      return `${dd}-${MON[m - 1]}-${y}`;
    case "d MMM yyyy":
      return `${d} ${MON[m - 1]} ${y}`;
    case "dmy-dot":
      return `${dd}.${mm}.${y}`;
    case "serial":
      return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
    default:
      return iso;
  }
}

const HEADERS: Record<Exclude<HeaderStyle, "none">, Record<string, string>> = {
  bank: {
    date: "Date",
    desc: "Narration",
    debit: "Withdrawal Amt.",
    credit: "Deposit Amt.",
    amount: "Amount",
    flag: "Dr/Cr",
    bal: "Closing Balance",
    value: "Value Dt",
    ref: "Chq./Ref.No.",
    serial: "S No.",
    branch: "Branch Code",
  },
  generic: {
    date: "Txn Date",
    desc: "Description",
    debit: "Debit",
    credit: "Credit",
    amount: "Amount (INR)",
    flag: "Type",
    bal: "Balance",
    value: "Value Date",
    ref: "Reference",
    serial: "Sr",
    branch: "Branch",
  },
  obscure: {
    date: "D",
    desc: "Desc",
    debit: "Out",
    credit: "In",
    amount: "Amt",
    flag: "T",
    bal: "Bal",
    value: "V",
    ref: "R",
    serial: "#",
    branch: "B",
  },
  hindi: {
    date: "तारीख",
    desc: "विवरण",
    debit: "निकासी",
    credit: "जमा",
    amount: "राशि",
    flag: "प्रकार",
    bal: "शेष",
    value: "मूल्य तिथि",
    ref: "संदर्भ",
    serial: "क्र.",
    branch: "शाखा",
  },
};

export interface Rendered {
  table: Table;
  /** 1-based file line of each ledger row. */
  lines: number[];
  /** Column index of each role, for the corruptions. */
  cols: { debit?: number; credit?: number; amount?: number; flag?: number; bal?: number };
}

export function render(l: Ledger, s: Style, r: R): Rendered {
  const card = l.kind === "card";
  // balances in the statement's own terms
  let b = l.opening;
  const printed: bigint[] = [];
  for (const row of l.rows) {
    b += row.amount;
    printed.push(card ? -b : b);
  }
  const hs = s.header === "none" ? null : HEADERS[s.header];
  const flagWords: Record<string, [string, string]> = {
    "flag-drcr": ["Dr", "Cr"],
    "flag-type": ["DEBIT", "CREDIT"],
    "flag-wd": ["W", "D"],
  };

  // the column plan, left to right
  const plan: string[] = [];
  if (s.serialCol) plan.push("serial");
  plan.push("date");
  if (s.valueDateCol) plan.push("value");
  plan.push("desc");
  if (s.refCol) plan.push("ref");
  if (s.branchCol) plan.push("branch");
  if (s.amount === "split") plan.push(...(s.creditFirst ? ["credit", "debit"] : ["debit", "credit"]));
  else if (s.amount === "signed" || s.amount === "suffix") plan.push("amount");
  else plan.push("amount", "flag");
  if (s.balance) plan.push("bal");
  const col = (role: string) => plan.indexOf(role);

  const wrapCols = plan.length;
  const blank = (): (string | number)[] => new Array(wrapCols).fill("");

  const blocks: { lines: (string | number)[][]; ledgerIndex: number }[] = [];
  l.rows.forEach((row, i) => {
    const cells = blank();
    const m = row.amount;
    const mag = m < 0n ? -m : m;
    cells[col("serial")] = i + 1;
    cells[col("date")] = fmtDate(row.date, s.date);
    if (s.valueDateCol) cells[col("value")] = fmtDate(row.date, s.date);
    cells[col("desc")] = row.desc;
    if (s.refCol) cells[col("ref")] = String(int(r, 100000, 999999999));
    if (s.branchCol) cells[col("branch")] = String(int(r, 100, 999));
    // card statements print what is owed and show purchases as the positive thing
    if (s.amount === "split") {
      const target = m === 0n ? (chance(r, 0.5) ? "debit" : "credit") : m < 0n ? "debit" : "credit";
      cells[col(target)] = num(mag, s.num);
    } else if (s.amount === "signed") {
      const shown = card ? -m : m; // a card statement shows a purchase as a positive amount
      cells[col("amount")] = num(shown, s.num);
    } else if (s.amount === "suffix") {
      const text = String(num(mag, s.num === "number" ? "plain" : s.num));
      cells[col("amount")] = card ? (m > 0n ? `${text} Cr` : text) : m < 0n ? `${text} Dr` : `${text} Cr`;
    } else {
      const [dr, cr] = flagWords[s.amount] as [string, string];
      cells[col("amount")] = num(mag, s.num);
      cells[col("flag")] = m < 0n ? dr : cr;
    }
    if (s.balance) {
      const p = printed[i] as bigint;
      cells[col("bal")] =
        s.balanceTags && !card && s.num !== "number"
          ? `${num(p < 0n ? -p : p, s.num)} ${p < 0n ? "Dr" : "Cr"}`
          : num(p, s.num);
    }
    const lines: (string | number)[][] = [cells];
    const text = row.desc;
    if (s.wrap && text.length > 18 && chance(r, 0.5)) {
      const at = text.lastIndexOf(" ", 18);
      if (at > 5) {
        cells[col("desc")] = text.slice(0, at);
        const cont = blank();
        cont[col("desc")] = text.slice(at + 1);
        lines.push(cont);
      }
    }
    blocks.push({ lines, ledgerIndex: i });
  });

  // newest first: reverse the order of the rows, keeping each row with its wrapped continuation
  let ordered = blocks;
  if (s.shuffleWithinDay) {
    ordered = shuffleDays(blocks, l, r);
  }
  if (s.newestFirst) ordered = [...ordered].reverse();

  const hmap: Record<string, string> = hs ? { ...hs, bal: hs.bal as string } : {};
  const header: (string | number)[] | null = hs ? plan.map((p) => hmap[p] ?? "") : null;

  const table: Table = [];
  for (let i = 0; i < s.banner; i++)
    table.push([
      pick(r, [
        "XYZ BANK LTD",
        "Statement of Account",
        "Customer: Invented Person",
        "Account No: 1234567890",
        "Period: 01/04/2025 to 31/03/2026",
      ]),
    ]);
  if (s.banner > 0 && chance(r, 0.5)) table.push([]);
  if (s.openingRow && s.balance) {
    const row = blank();
    row[col("date")] = fmtDate((l.rows[0] as LRow).date, s.date);
    row[col("desc")] = "Opening Balance";
    const o = card ? -l.opening : l.opening;
    row[col("bal")] = num(o, s.num);
    if (header) table.push(header);
    table.push(row);
  } else if (header) table.push(header);
  if (s.maskedRow && header && !(s.openingRow && s.balance)) table.push(header.map(() => "********"));
  if (s.colNumbers && header && !(s.openingRow && s.balance)) table.push(header.map((_, i) => String(i + 1)));
  const lines: number[] = new Array(l.rows.length).fill(0);
  let sinceHeader = 0;
  for (const blk of ordered) {
    if (s.repeatHeader && header && sinceHeader >= 20) {
      table.push(["Page 2 of 5"]);
      table.push(header);
      sinceHeader = 0;
    }
    if (s.blanks && chance(r, 0.03)) table.push([]);
    if (s.pageFurniture && chance(r, 0.04)) {
      table.push(["Generated on 25/10/2026 14:22:07"]);
      table.push(["Branch: MG Road Branch, Bengaluru 560001", "", "", "Page 1 of 3"]);
    }
    lines[blk.ledgerIndex] = table.length + 1;
    for (const line of blk.lines) table.push(line);
    sinceHeader++;
  }
  if (s.footer) {
    const total = blank();
    total[col("desc")] = "Total";
    table.push(total);
    const closing = blank();
    closing[col("desc")] = "Closing Balance";
    if (s.balance) closing[col("bal")] = num(printed[printed.length - 1] as bigint, s.num);
    table.push(closing);
    table.push(["This is a computer generated statement and needs no signature"]);
  }
  if (s.summaryBlock) {
    table.push([]);
    table.push(["STATEMENT SUMMARY  :-"]);
    table.push(["Opening Balance", "", "", "", "Debits", "Credits", "Closing Bal"]);
    table.push(["515839.16", "", "", "", "27331.09", "28350", "516858.07"]);
    table.push([]);
    table.push(["", "", "", "", "Dr Count", "Cr Count", ""]);
    table.push(["", "", "", "", "61", "1", ""]);
  }
  return {
    table,
    lines,
    cols: {
      debit: col("debit") >= 0 ? col("debit") : undefined,
      credit: col("credit") >= 0 ? col("credit") : undefined,
      amount: col("amount") >= 0 ? col("amount") : undefined,
      flag: col("flag") >= 0 ? col("flag") : undefined,
      bal: col("bal") >= 0 ? col("bal") : undefined,
    },
  };
}

/** Same-day rows with distinct amounts listed in a different order from their balances. */
function shuffleDays<T extends { ledgerIndex: number }>(blocks: T[], l: Ledger, r: R): T[] {
  const out: T[] = [];
  let i = 0;
  while (i < blocks.length) {
    let j = i;
    const day = (l.rows[(blocks[i] as T).ledgerIndex] as LRow).date;
    while (j + 1 < blocks.length && (l.rows[(blocks[j + 1] as T).ledgerIndex] as LRow).date === day) j++;
    const grp = blocks.slice(i, j + 1);
    const amounts = new Set(grp.map((b) => (l.rows[b.ledgerIndex] as LRow).amount));
    if (grp.length > 1 && amounts.size === grp.length && grp.length <= 4) {
      for (let k = grp.length - 1; k > 0; k--) {
        const x = Math.floor(r() * (k + 1));
        [grp[k], grp[x]] = [grp[x] as T, grp[k] as T];
      }
    }
    out.push(...grp);
    i = j + 1;
  }
  return out;
}

export function randomStyle(r: R, over: Partial<Style> = {}): Style {
  const s: Style = {
    amount: pick(r, ["split", "split", "signed", "flag-drcr", "flag-type", "flag-wd", "suffix"] as const),
    num: pick(r, ["plain", "intl", "lakh", "rupee", "number"] as const),
    date: pick(r, [
      "dmy-slash",
      "dmy-slash",
      "dmy-dash-yy",
      "dd-MMM-yyyy",
      "d MMM yyyy",
      "iso",
      "serial",
      "dmy-dot",
    ] as const),
    header: pick(r, ["bank", "generic", "obscure", "hindi", "none"] as const),
    newestFirst: chance(r, 0.4),
    balance: true,
    balanceTags: chance(r, 0.2),
    serialCol: chance(r, 0.3),
    valueDateCol: chance(r, 0.3),
    refCol: chance(r, 0.4),
    branchCol: chance(r, 0.2),
    creditFirst: chance(r, 0.15),
    banner: chance(r, 0.6) ? int(r, 1, 4) : 0,
    wrap: chance(r, 0.4),
    repeatHeader: chance(r, 0.3),
    footer: chance(r, 0.5),
    maskedRow: chance(r, 0.2),
    summaryBlock: chance(r, 0.25),
    colNumbers: chance(r, 0.15),
    pageFurniture: chance(r, 0.2),
    openingRow: chance(r, 0.15),
    blanks: chance(r, 0.3),
    shuffleWithinDay: false,
    ...over,
  };
  // a spreadsheet number cell cannot carry a Dr/Cr tag, and an Excel day number needs no ISO text beside it
  if (s.num === "number") s.balanceTags = false;
  return s;
}
