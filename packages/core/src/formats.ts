/**
 * Readers for the file formats other finance tools export. Each reader turns bytes you already have
 * into one neutral "staged" shape; nothing here touches a database or the network, so every reader is
 * exact, deterministic and testable on its own.
 */
import { type IsoDate, parseDate, toIso } from "./dates.js";
import { readIsin } from "./isin.js";
import { exponentOf } from "./money.js";

export interface StagedSplit {
  category: string;
  amountMinor: bigint;
  memo: string;
}

export interface StagedTransaction {
  line: number;
  date: IsoDate;
  /** Signed minor units: money out is negative. */
  amountMinor: bigint;
  payee: string;
  memo: string;
  /** Account name as written in the file ("" when the file is for one account). */
  account: string;
  currency: string;
  category: string;
  tags: string[];
  notes: string;
  /** A stable id from the source (OFX FITID), used to avoid importing twice. */
  externalId: string;
  /** Present when the file marks this as a move to another account of the user's. */
  transferTo: string;
  splits: StagedSplit[];
}

export interface StagedTrade {
  line: number;
  date: IsoDate;
  account: string;
  ticker: string;
  /** Positive buys, negative sells; a decimal string with at most 8 places. */
  qty: string;
  price: string;
  feeMinor: bigint;
  currency: string;
  name: string;
  /** A valid ISIN from the file, or "" (a bad one is dropped with a warning); it identifies the security before the ticker does. */
  isin?: string;
}

export interface StagedAccount {
  name: string;
  kind: string;
  currency: string;
  institution: string;
  balanceMinor: bigint;
  balanceDate: IsoDate | null;
}

export interface StagedCategory {
  name: string;
  parent: string;
  kind: "income" | "expense" | "transfer";
  color: string;
}

export interface StagedMerchant {
  name: string;
  websiteUrl: string;
  color: string;
}

export interface StagedRule {
  name: string;
  active: boolean;
  effectiveDate: string | null;
  stopProcessing: boolean;
  conditions: unknown;
  actions: unknown;
}

export type ImportFormat =
  | "qif"
  | "ofx"
  | "mint"
  | "ynab"
  | "actual"
  | "trades"
  | "accounts"
  | "categories"
  | "merchants"
  | "rules"
  | "pdf";

export interface Staged {
  format: ImportFormat;
  transactions: StagedTransaction[];
  trades: StagedTrade[];
  accounts: StagedAccount[];
  categories: StagedCategory[];
  merchants: StagedMerchant[];
  rules: StagedRule[];
  /** Opening balance found in the file (QIF "Opening Balance"), per account name ("" = single account). */
  openingBalances: { account: string; date: IsoDate; amountMinor: bigint }[];
  warnings: string[];
  /** For files that carry the account's own currency / type. */
  fileCurrency: string;
  fileAccountType: string;
}

export function emptyStaged(format: ImportFormat): Staged {
  return {
    format,
    transactions: [],
    trades: [],
    accounts: [],
    categories: [],
    merchants: [],
    rules: [],
    openingBalances: [],
    warnings: [],
    fileCurrency: "",
    fileAccountType: "",
  };
}

// ------------------------------------------------------------------ helpers
/** Lenient money text -> minor units: "1,234.50", "(45.00)", "-45", "45 CR", "1.234,56". Null if not a number. */
export function leniantMinor(raw: string, currency: string): bigint | null {
  let t = raw.trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  t = t.replace(/\b(cr|dr)\b\.?$/i, (m) => {
    if (/dr/i.test(m)) neg = !neg;
    return "";
  });
  t = t.replace(/[^\d.,\-+]/g, "");
  if (t.startsWith("-")) {
    neg = !neg;
    t = t.slice(1);
  } else if (t.startsWith("+")) t = t.slice(1);
  if (t.endsWith("-")) {
    neg = !neg;
    t = t.slice(0, -1);
  }
  if (!/\d/.test(t)) return null;
  const lastComma = t.lastIndexOf(",");
  const lastDot = t.lastIndexOf(".");
  if (lastComma > lastDot) {
    // 1.234,56 (European) or 1,234 (thousands only)
    const after = t.length - lastComma - 1;
    t = lastDot === -1 && after === 3 ? t.replace(/,/g, "") : t.replace(/\./g, "").replace(",", ".");
  } else {
    t = t.replace(/,/g, "");
  }
  const exp = exponentOf(currency);
  const m = /^(\d*)(?:\.(\d*))?$/.exec(t);
  if (!m) return null;
  const whole = m[1] || "0";
  let frac = m[2] ?? "";
  if (frac.length > exp) {
    // extra precision is only acceptable when it is zeros (45.0000)
    if (/[1-9]/.test(frac.slice(exp))) return null;
    frac = frac.slice(0, exp);
  }
  frac = frac.padEnd(exp, "0");
  const v = BigInt(whole + frac);
  return neg ? -v : v;
}

function blankTx(): StagedTransaction {
  return {
    line: 0,
    date: "",
    amountMinor: 0n,
    payee: "",
    memo: "",
    account: "",
    currency: "",
    category: "",
    tags: [],
    notes: "",
    externalId: "",
    transferTo: "",
    splits: [],
  };
}

// ------------------------------------------------------------------ QIF
type DateOrder = "mdy" | "dmy";

function qifDate(raw: string, order: DateOrder): IsoDate | null {
  const t = raw.trim().replace(/\s+/g, "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return parseDate(t);
  // Quicken writes 1/5'09 (apostrophe = year 2000+)
  const m = /^(\d{1,2})[/.-](\d{1,2})['/.-](\d{2,4})$/.exec(t);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  let y = Number(m[3]);
  if (m[3] && m[3].length === 2) {
    const apostrophe = /'/.test(raw);
    y = apostrophe || y < 70 ? 2000 + y : 1900 + y;
  }
  const [month, day] = order === "mdy" ? [a, b] : [b, a];
  return toIso(y, month, day);
}

/** Decide month-first or day-first from the data: any component above 12 settles it. */
function detectDateOrder(rawDates: string[], fallback: DateOrder): { order: DateOrder; ambiguous: boolean } {
  let firstOver12 = false;
  let secondOver12 = false;
  for (const d of rawDates) {
    const m = /^(\d{1,2})[/.-]\s*(\d{1,2})/.exec(d.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) firstOver12 = true;
    if (Number(m[2]) > 12) secondOver12 = true;
  }
  if (firstOver12 && !secondOver12) return { order: "dmy", ambiguous: false };
  if (secondOver12 && !firstOver12) return { order: "mdy", ambiguous: false };
  return { order: fallback, ambiguous: !(firstOver12 || secondOver12) && rawDates.length > 0 };
}

interface QifRecord {
  line: number;
  type: string;
  account: string;
  fields: { code: string; value: string; line: number }[];
}

function qifRecords(text: string): {
  records: QifRecord[];
  accounts: { name: string; type: string; description: string }[];
} {
  const records: QifRecord[] = [];
  const accounts: { name: string; type: string; description: string }[] = [];
  let section = "Bank";
  let currentAccount = "";
  let inAccountList = false;
  let fields: QifRecord["fields"] = [];
  let startLine = 0;
  const lines = text.replace(/^﻿/, "").split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] as string;
    if (raw === "") continue;
    if (raw.startsWith("!")) {
      const header = raw.slice(1).trim();
      if (/^account$/i.test(header)) {
        inAccountList = true;
      } else if (/^type:/i.test(header)) {
        inAccountList = false;
        section = header.slice(5).trim();
      } else {
        inAccountList = false;
      }
      fields = [];
      continue;
    }
    if (raw === "^") {
      if (inAccountList) {
        const name = fields.find((f) => f.code === "N")?.value ?? "";
        const type = fields.find((f) => f.code === "T")?.value ?? "";
        const description = fields.find((f) => f.code === "D")?.value ?? "";
        if (name) {
          accounts.push({ name, type, description });
          currentAccount = name; // transactions that follow belong to it
        }
      } else if (fields.length > 0) {
        records.push({ line: startLine, type: section, account: currentAccount, fields });
      }
      fields = [];
      continue;
    }
    if (fields.length === 0) startLine = i + 1;
    fields.push({ code: raw.charAt(0), value: raw.slice(1), line: i + 1 });
  }
  if (fields.length > 0 && !inAccountList)
    records.push({ line: startLine, type: section, account: currentAccount, fields });
  return { records, accounts };
}

const QIF_KIND: Record<string, string> = {
  bank: "bank",
  cash: "cash",
  ccard: "credit_card",
  "oth a": "other_asset",
  "oth l": "other_liability",
  invst: "investment",
  port: "investment",
  mutual: "investment",
};

export interface QifOptions {
  currency: string;
  /** Used only when the dates themselves do not reveal the order. */
  dateOrder?: DateOrder;
}

export function parseQif(text: string, opts: QifOptions): Staged {
  const out = emptyStaged("qif");
  out.fileCurrency = opts.currency;
  const { records, accounts } = qifRecords(text);
  const get = (r: QifRecord, code: string) => r.fields.find((f) => f.code === code)?.value.trim() ?? "";

  const dates = records.map((r) => get(r, "D")).filter(Boolean);
  const { order, ambiguous } = detectDateOrder(dates, opts.dateOrder ?? "mdy");
  if (ambiguous) {
    out.warnings.push(
      `Every date in this file could be read as ${order === "mdy" ? "month/day" : "day/month"} or the other way round; ${order === "mdy" ? "month first" : "day first"} was assumed. Check the dates before importing.`,
    );
  }

  for (const a of accounts) {
    out.accounts.push({
      name: a.name,
      kind: QIF_KIND[a.type.toLowerCase()] ?? "bank",
      currency: opts.currency,
      institution: "",
      balanceMinor: 0n,
      balanceDate: null,
    });
  }
  const first = records[0];
  out.fileAccountType = first?.type ?? "";

  for (const r of records) {
    const type = r.type.toLowerCase();
    const dateRaw = get(r, "D");
    const date = qifDate(dateRaw, order);
    if (!date) {
      out.warnings.push(
        `Line ${r.line}: the date "${dateRaw}" was not understood, so that entry was skipped.`,
      );
      continue;
    }

    // opening balance
    const payee = get(r, "P");
    const categoryField = get(r, "L");
    if (/^opening balance$/i.test(payee) && type !== "invst") {
      const amt = leniantMinor(get(r, "T") || get(r, "U"), opts.currency);
      if (amt !== null) {
        const acct = /^\[(.+)\]$/.exec(categoryField)?.[1] ?? r.account;
        out.openingBalances.push({ account: acct, date, amountMinor: amt });
      }
      continue;
    }

    if (type === "invst" || type === "port" || type === "mutual") {
      const action = get(r, "N").toLowerCase();
      const ticker = get(r, "Y");
      const qty = get(r, "Q").replace(/,/g, "");
      const price = get(r, "I").replace(/,/g, "");
      const total = leniantMinor(get(r, "T") || get(r, "U"), opts.currency);
      const commission = leniantMinor(get(r, "O"), opts.currency) ?? 0n;
      const buy = /^(buy|buyx|reinvdiv|reinvint|reinvsh|reinvlg|shrsin)/.test(action);
      const sell = /^(sell|sellx|shrsout)/.test(action);
      if ((buy || sell) && ticker && /^\d+(\.\d+)?$/.test(qty) && /^\d+(\.\d+)?$/.test(price)) {
        out.trades.push({
          line: r.line,
          date,
          account: r.account,
          ticker,
          qty: buy ? qty : `-${qty}`,
          price,
          feeMinor: commission < 0n ? -commission : commission,
          currency: opts.currency,
          name: payee || ticker,
        });
        continue;
      }
      // dividends, interest and cash movements become ordinary transactions on the account
      if (total !== null && total !== 0n) {
        const tx = blankTx();
        tx.line = r.line;
        tx.date = date;
        tx.amountMinor = /^(div|intinc|cgshort|cglong|cgmid|miscinc|xin|contrib)/.test(action)
          ? total < 0n
            ? -total
            : total
          : /^(xout|withdrwx|miscexp|margint|rtrncap)/.test(action)
            ? total > 0n
              ? -total
              : total
            : total;
        tx.payee = payee || (ticker ? `${action.toUpperCase()} ${ticker}` : action.toUpperCase());
        tx.memo = get(r, "M");
        tx.account = r.account;
        tx.currency = opts.currency;
        tx.category = /^\[/.test(categoryField) ? "" : (categoryField.split("/")[0] ?? "");
        out.transactions.push(tx);
      }
      continue;
    }

    const amt = leniantMinor(get(r, "T") || get(r, "U"), opts.currency);
    if (amt === null) {
      out.warnings.push(`Line ${r.line}: the amount was not understood, so that entry was skipped.`);
      continue;
    }
    const tx = blankTx();
    tx.line = r.line;
    tx.date = date;
    tx.amountMinor = amt;
    tx.payee = payee;
    tx.memo = get(r, "M");
    tx.account = r.account;
    tx.currency = opts.currency;
    const transfer = /^\[(.+)\]$/.exec(categoryField);
    if (transfer) tx.transferTo = transfer[1] as string;
    else tx.category = categoryField.split("/")[0]?.trim() ?? "";
    tx.notes = get(r, "N");

    // splits: S category, E memo, $ amount (repeating)
    let cat = "";
    let memo = "";
    for (const f of r.fields) {
      if (f.code === "S") cat = f.value.trim();
      else if (f.code === "E") memo = f.value.trim();
      else if (f.code === "$") {
        const v = leniantMinor(f.value, opts.currency);
        if (v !== null) tx.splits.push({ category: cat, amountMinor: v, memo });
        cat = "";
        memo = "";
      }
    }
    if (tx.splits.length > 0) {
      const sum = tx.splits.reduce((s, x) => s + x.amountMinor, 0n);
      if (sum !== amt) {
        out.warnings.push(
          `Line ${r.line}: the split parts do not add up to the total, so the split was dropped.`,
        );
        tx.splits = [];
      }
    }
    out.transactions.push(tx);
  }
  return out;
}

// ------------------------------------------------------------------ OFX / QFX
function ofxTag(block: string, tag: string): string {
  const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, "i").exec(block);
  return (m?.[1] ?? "").trim();
}

function ofxDate(raw: string): IsoDate | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(raw.trim());
  return m ? toIso(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

const unescapeXml = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");

export function parseOfx(text: string, fallbackCurrency: string): Staged {
  const out = emptyStaged("ofx");
  const body = text.replace(/^[\s\S]*?<OFX>/i, "<OFX>");
  const currency = ofxTag(body, "CURDEF") || fallbackCurrency;
  out.fileCurrency = currency;
  const acctId = ofxTag(body, "ACCTID");
  const acctType = ofxTag(body, "ACCTTYPE") || (/<CCSTMTRS>/i.test(body) ? "CREDITCARD" : "CHECKING");
  out.fileAccountType = acctType;
  const accountName = acctId ? `Account ${acctId.slice(-4)}` : "";
  out.accounts.push({
    name: accountName,
    kind: /credit/i.test(acctType) ? "credit_card" : /sav/i.test(acctType) ? "bank" : "bank",
    currency,
    institution: ofxTag(body, "ORG"),
    balanceMinor: leniantMinor(ofxTag(body, "BALAMT"), currency) ?? 0n,
    balanceDate: ofxDate(ofxTag(body, "DTASOF")),
  });

  const blocks =
    body.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>|$)/gi) ?? [];
  blocks.forEach((b, i) => {
    const date = ofxDate(ofxTag(b, "DTPOSTED"));
    const amt = leniantMinor(ofxTag(b, "TRNAMT"), currency);
    if (!date || amt === null) {
      out.warnings.push(`Transaction ${i + 1}: the date or amount was not understood, so it was skipped.`);
      return;
    }
    const tx = blankTx();
    tx.line = i + 1;
    tx.date = date;
    tx.amountMinor = amt;
    tx.payee = unescapeXml(ofxTag(b, "NAME") || ofxTag(b, "PAYEE"));
    tx.memo = unescapeXml(ofxTag(b, "MEMO"));
    tx.account = accountName;
    tx.currency = currency;
    tx.externalId = ofxTag(b, "FITID");
    out.transactions.push(tx);
  });
  if (out.transactions.length === 0) out.warnings.push("No transactions were found in this file.");
  return out;
}

// ------------------------------------------------------------------ CSV tables from other tools
type Row = Record<string, string>;

function toRows(table: (string | number | null | undefined)[][]): {
  headers: string[];
  rows: Row[];
  headerLine: number;
} {
  const norm = (c: unknown) => String(c ?? "").trim();
  // header = first row with at least two non-empty cells that is followed by data
  const idx = table.findIndex((r) => r.filter((c) => norm(c) !== "").length >= 2);
  const headerRow = table[idx] ?? [];
  const headers = headerRow.map((c) => norm(c).replace(/^﻿/, ""));
  const rows: Row[] = [];
  for (let i = idx + 1; i < table.length; i++) {
    const r = table[i] ?? [];
    if (r.every((c) => norm(c) === "")) continue;
    const o: Row = {};
    headers.forEach((h, k) => {
      o[h] = norm(r[k]);
    });
    o.__line = String(i + 1);
    rows.push(o);
  }
  return { headers, rows, headerLine: idx + 1 };
}

const lc = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function pick(row: Row, headers: string[], ...names: string[]): string {
  const wanted = names.map(lc);
  for (const h of headers) if (wanted.includes(lc(h))) return row[h] ?? "";
  return "";
}

/** Which known layout a table is, from its header words. */
export function detectTableFormat(headers: readonly string[]): ImportFormat | null {
  const h = new Set(headers.map(lc));
  const has = (...n: string[]) => n.every((x) => h.has(x));
  if (
    has("outflow", "inflow") &&
    (h.has("payee") || h.has("category group category") || h.has("master category"))
  )
    return "ynab";
  if (has("original description") || (has("account name", "transaction type") && h.has("description")))
    return "mint";
  if (
    has("date", "account", "payee") &&
    (h.has("category group") || h.has("notes")) &&
    h.has("amount") &&
    !h.has("description")
  )
    return "actual";
  if (has("ticker") && has("qty") && has("price")) return "trades";
  if (has("ticker") && has("quantity") && has("price")) return "trades";
  if (has("name", "conditions", "actions")) return "rules";
  if (has("name", "website") || has("name", "website url")) return "merchants";
  if (has("name", "parent") && (h.has("kind") || h.has("type") || h.has("classification")))
    return "categories";
  if (
    has("name", "currency") &&
    (h.has("balance") || h.has("opening balance") || h.has("type") || h.has("kind"))
  )
    return "accounts";
  return null;
}

function amountFromRow(
  row: Row,
  headers: string[],
  currency: string,
  convention: "inflows_positive" | "inflows_negative",
): bigint | null {
  const debit = pick(row, headers, "outflow", "debit", "withdrawal");
  const credit = pick(row, headers, "inflow", "credit", "deposit");
  if (debit || credit) {
    const d = debit ? leniantMinor(debit, currency) : 0n;
    const c = credit ? leniantMinor(credit, currency) : 0n;
    if (d === null || c === null) return null;
    return (c < 0n ? -c : c) - (d < 0n ? -d : d);
  }
  const a = pick(row, headers, "amount");
  const v = leniantMinor(a, currency);
  if (v === null) return null;
  return convention === "inflows_positive" ? v : -v;
}

export interface TableOptions {
  currency: string;
  dateOrder?: DateOrder;
}

function transactionsFromTable(
  format: "mint" | "ynab" | "actual",
  table: (string | number | null | undefined)[][],
  o: TableOptions,
): Staged {
  const out = emptyStaged(format);
  out.fileCurrency = o.currency;
  const { headers, rows } = toRows(table);
  const dateOrder: DateOrder = o.dateOrder ?? "mdy";
  for (const r of rows) {
    const line = Number(r.__line);
    const dateRaw = pick(r, headers, "date");
    const date = parseDate(dateRaw, { order: dateOrder });
    if (!date) {
      out.warnings.push(`Row ${line}: the date "${dateRaw}" was not understood, so it was skipped.`);
      continue;
    }
    let amount = amountFromRow(r, headers, o.currency, "inflows_positive");
    if (amount === null) {
      out.warnings.push(`Row ${line}: the amount was not understood, so it was skipped.`);
      continue;
    }
    const tx = blankTx();
    tx.line = line;
    tx.date = date;
    if (format === "mint") {
      // Mint writes positive amounts with a "debit"/"credit" word in Transaction Type
      const kind = pick(r, headers, "transaction type").toLowerCase();
      const raw = leniantMinor(pick(r, headers, "amount"), o.currency);
      if (raw !== null) amount = kind === "debit" ? -(raw < 0n ? -raw : raw) : raw < 0n ? -raw : raw;
      tx.payee = pick(r, headers, "description");
      tx.memo = pick(r, headers, "original description");
      tx.account = pick(r, headers, "account name");
      tx.category = pick(r, headers, "category");
      tx.tags = pick(r, headers, "labels")
        .split(/[,;]\s*/)
        .filter(Boolean);
      tx.notes = pick(r, headers, "notes");
    } else if (format === "ynab") {
      tx.payee = pick(r, headers, "payee");
      tx.memo = pick(r, headers, "memo");
      tx.account = pick(r, headers, "account");
      const combined = pick(r, headers, "category group category");
      const group = pick(r, headers, "category group", "master category");
      const sub = pick(r, headers, "category", "sub category");
      tx.category =
        (combined.includes(": ") ? (combined.split(": ").pop() ?? combined) : combined) || sub || group;
    } else {
      tx.payee = pick(r, headers, "payee");
      tx.memo = pick(r, headers, "notes");
      tx.account = pick(r, headers, "account");
      tx.category = pick(r, headers, "category");
    }
    tx.amountMinor = amount;
    tx.currency = pick(r, headers, "currency") || o.currency;
    out.transactions.push(tx);
  }
  return out;
}

export function parseMintTable(t: (string | number | null | undefined)[][], o: TableOptions): Staged {
  return transactionsFromTable("mint", t, o);
}
export function parseYnabTable(t: (string | number | null | undefined)[][], o: TableOptions): Staged {
  return transactionsFromTable("ynab", t, o);
}
export function parseActualTable(t: (string | number | null | undefined)[][], o: TableOptions): Staged {
  return transactionsFromTable("actual", t, o);
}

export function parseTradesTable(table: (string | number | null | undefined)[][], o: TableOptions): Staged {
  const out = emptyStaged("trades");
  out.fileCurrency = o.currency;
  const { headers, rows } = toRows(table);
  for (const r of rows) {
    const line = Number(r.__line);
    const dateRaw = pick(r, headers, "date", "trade date");
    const date = parseDate(dateRaw, { order: o.dateOrder ?? "mdy" });
    const ticker = pick(r, headers, "ticker", "symbol", "security");
    let qty = pick(r, headers, "qty", "quantity", "units").replace(/,/g, "");
    const price = pick(r, headers, "price", "rate").replace(/,/g, "");
    const side = pick(r, headers, "side", "type", "action").toLowerCase();
    if (!date || !ticker || !/^-?\d+(\.\d+)?$/.test(qty) || !/^\d+(\.\d+)?$/.test(price)) {
      out.warnings.push(`Row ${line}: needs a date, ticker, quantity and price, so it was skipped.`);
      continue;
    }
    if (/^sell|^s$/.test(side) && !qty.startsWith("-")) qty = `-${qty}`;
    const cur = pick(r, headers, "currency") || o.currency;
    const isinCell = pick(r, headers, "isin");
    const isin = readIsin(isinCell);
    if (isinCell && !isin) out.warnings.push(`Row ${line}: "${isinCell}" is not a valid ISIN, so it was ignored and the ticker was used.`);
    out.trades.push({
      line,
      date,
      account: pick(r, headers, "account"),
      isin,
      ticker,
      qty,
      price,
      feeMinor: leniantMinor(pick(r, headers, "fee", "brokerage", "commission"), cur) ?? 0n,
      currency: cur,
      name: pick(r, headers, "name", "description"),
    });
  }
  return out;
}

const KINDS = new Set([
  "bank",
  "cash",
  "credit_card",
  "loan",
  "investment",
  "crypto",
  "property",
  "vehicle",
  "other_asset",
  "other_liability",
  "other",
]);
const KIND_ALIAS: Record<string, string> = {
  checking: "bank",
  savings: "bank",
  current: "bank",
  depository: "bank",
  "credit card": "credit_card",
  creditcard: "credit_card",
  card: "credit_card",
  mortgage: "loan",
  brokerage: "investment",
  demat: "investment",
  asset: "other_asset",
  liability: "other_liability",
};

export function parseAccountsTable(table: (string | number | null | undefined)[][], o: TableOptions): Staged {
  const out = emptyStaged("accounts");
  out.fileCurrency = o.currency;
  const { headers, rows } = toRows(table);
  for (const r of rows) {
    const name = pick(r, headers, "name", "account", "account name");
    if (!name) continue;
    const kindRaw = lc(pick(r, headers, "kind", "type", "account type"));
    const kind = KINDS.has(kindRaw.replace(/ /g, "_"))
      ? kindRaw.replace(/ /g, "_")
      : (KIND_ALIAS[kindRaw] ?? "bank");
    const cur = (pick(r, headers, "currency") || o.currency).toUpperCase();
    const bal = leniantMinor(pick(r, headers, "balance", "opening balance", "current balance"), cur) ?? 0n;
    out.accounts.push({
      name,
      kind,
      currency: cur,
      institution: pick(r, headers, "institution", "bank", "provider"),
      balanceMinor: bal,
      balanceDate: parseDate(pick(r, headers, "balance date", "opening date", "date"), {}),
    });
  }
  return out;
}

export function parseCategoriesTable(table: (string | number | null | undefined)[][]): Staged {
  const out = emptyStaged("categories");
  const { headers, rows } = toRows(table);
  for (const r of rows) {
    const name = pick(r, headers, "name");
    if (!name) continue;
    const kindRaw = lc(pick(r, headers, "kind", "type", "classification"));
    const kind = kindRaw.startsWith("inc") ? "income" : kindRaw.startsWith("tr") ? "transfer" : "expense";
    const color = pick(r, headers, "color", "colour");
    out.categories.push({
      name,
      parent: pick(r, headers, "parent", "parent category"),
      kind,
      color: /^#[0-9a-f]{6}$/i.test(color) ? color : "",
    });
  }
  return out;
}

export function parseMerchantsTable(table: (string | number | null | undefined)[][]): Staged {
  const out = emptyStaged("merchants");
  const { headers, rows } = toRows(table);
  for (const r of rows) {
    const name = pick(r, headers, "name");
    if (!name) continue;
    const color = pick(r, headers, "color", "colour");
    out.merchants.push({
      name,
      websiteUrl: pick(r, headers, "website", "website url", "url"),
      color: /^#[0-9a-f]{6}$/i.test(color) ? color : "",
    });
  }
  return out;
}

export function parseRulesTable(table: (string | number | null | undefined)[][]): Staged {
  const out = emptyStaged("rules");
  const { headers, rows } = toRows(table);
  for (const r of rows) {
    const name = pick(r, headers, "name");
    let conditions: unknown;
    let actions: unknown;
    try {
      conditions = JSON.parse(pick(r, headers, "conditions") || "null");
      actions = JSON.parse(pick(r, headers, "actions") || "null");
    } catch {
      out.warnings.push(
        `Row ${r.__line}: the conditions or actions are not valid JSON, so the rule was skipped.`,
      );
      continue;
    }
    if (!conditions || !actions) {
      out.warnings.push(`Row ${r.__line}: a rule needs conditions and actions, so it was skipped.`);
      continue;
    }
    out.rules.push({
      name,
      active: !/^(false|0|no)$/i.test(pick(r, headers, "active") || "true"),
      effectiveDate: parseDate(pick(r, headers, "effective date", "effective_date"), {}),
      stopProcessing: /^(true|1|yes)$/i.test(pick(r, headers, "stop processing", "stop_processing")),
      conditions,
      actions,
    });
  }
  return out;
}

// ------------------------------------------------------------------ PDF statement text
const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec";
const DATE_AT_START = new RegExp(
  `^\\s*(\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{2,4}|\\d{1,2}[ \\-](?:${MONTHS})[a-z]*[ \\-,]*\\d{2,4}|\\d{4}-\\d{2}-\\d{2})\\b`,
  "i",
);
const MONEY_TOKEN = /(?<![\w.])\(?-?[\d,]+\.\d{2}\)?(?:\s?(?:cr|dr))?(?![\w.])/gi;

/**
 * Best-effort reader for a bank statement whose PDF has a text layer. It finds lines that begin with a
 * date and end with one to three amounts; with a running balance it works out each amount's direction
 * from how the balance moved, which is far more reliable than guessing from layout. Every row is a
 * candidate for a person to check, never trusted silently.
 */
export function parsePdfStatementText(text: string, o: TableOptions): Staged {
  const out = emptyStaged("pdf");
  out.fileCurrency = o.currency;
  const lines = text.split(/\r\n|\n|\r/);
  const order: DateOrder = o.dateOrder ?? "dmy";
  const parsed: { line: number; date: IsoDate; desc: string; nums: bigint[] }[] = [];
  lines.forEach((raw, i) => {
    const m = DATE_AT_START.exec(raw);
    if (!m) return;
    const date = parseDate(m[1] as string, { order });
    if (!date) return;
    const rest = raw.slice(m[0].length);
    const tokens = rest.match(MONEY_TOKEN) ?? [];
    if (tokens.length === 0) return;
    const nums = tokens.map((t) => leniantMinor(t, o.currency)).filter((n): n is bigint => n !== null);
    if (nums.length === 0) return;
    const firstTokenAt = rest.indexOf(tokens[0] as string);
    const desc = rest.slice(0, firstTokenAt).replace(/\s+/g, " ").trim();
    parsed.push({ line: i + 1, date, desc, nums });
  });

  // with 2+ numbers per line the last is the running balance; direction comes from its movement
  let prevBalance: bigint | null = null;
  for (const p of parsed) {
    const tx = blankTx();
    tx.line = p.line;
    tx.date = p.date;
    tx.payee = p.desc;
    tx.currency = o.currency;
    if (p.nums.length >= 2) {
      const bal = p.nums[p.nums.length - 1] as bigint;
      const amt = p.nums[p.nums.length - 2] as bigint;
      const abs = amt < 0n ? -amt : amt;
      if (prevBalance !== null) {
        tx.amountMinor =
          bal - prevBalance === abs ? abs : bal - prevBalance === -abs ? -abs : bal - prevBalance;
      } else {
        // first row: no previous balance to compare with, so a DR/CR marker or sign is all we have
        tx.amountMinor = amt;
      }
      prevBalance = bal;
    } else {
      tx.amountMinor = p.nums[0] as bigint;
    }
    out.transactions.push(tx);
  }
  if (out.transactions.length === 0) {
    out.warnings.push(
      "No transaction lines were found. If this is a scan or a photo, it has no text to read.",
    );
  } else {
    out.warnings.push("Statements in PDF vary a lot: check every row before importing.");
  }
  return out;
}

// ------------------------------------------------------------------ storing a staged import
/** JSON cannot carry bigint; staged data is stored with each bigint as {"$bigint":"123"}. */
export function stagedToJson(s: Staged): string {
  return JSON.stringify(s, (_k, v) => (typeof v === "bigint" ? { $bigint: v.toString() } : v));
}

export function stagedFromJson(text: string): Staged {
  return JSON.parse(text, (_k, v) =>
    v && typeof v === "object" && "$bigint" in v && typeof v.$bigint === "string" ? BigInt(v.$bigint) : v,
  ) as Staged;
}
