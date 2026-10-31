/**
 * Staged imports: read a file of any supported format into a neutral shape, show what it contains,
 * and write it only after the person has mapped accounts and agreed.
 */
import {
  detectTableFormat,
  emptyStaged,
  firstNegativePosition,
  formatDecimal,
  type ImportRow,
  parseAccountsTable,
  parseActualTable,
  parseCategoriesTable,
  parseDecimal,
  parseMerchantsTable,
  parseMintTable,
  parseOfx,
  parsePdfStatementText,
  parseQif,
  parseRulesTable,
  parseTradesTable,
  parseYnabTable,
  rowKeys,
  type Staged,
  type StagedTransaction,
  validateRuleShape,
  valueMinor,
} from "@financer/core";
import type pg from "pg";
import { badRequest } from "./errors.js";
import { loadSplits, loadTrades, refreshHoldings } from "./investments-service.js";
import { promotePending } from "./statement-reality-service.js";

type Db = Pick<pg.Pool, "query">;
type Cell = string | number | null;

export interface StageOptions {
  currency: string;
  dateOrder?: "dmy" | "mdy";
  /** Force a format instead of detecting it. */
  format?: string;
}

/** Decode text, trying UTF-8 then Windows-1252 (many bank exports are not UTF-8). */
export function decodeText(buf: Buffer): string {
  const utf8 = buf.toString("utf8");
  if (!utf8.includes("�")) return utf8;
  return new TextDecoder("windows-1252").decode(buf);
}

export async function pdfText(buf: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join("\n") : text;
}

export function parseByFormat(
  format: string,
  table: Cell[][],
  o: { currency: string; dateOrder?: "dmy" | "mdy" },
): Staged {
  switch (format) {
    case "mint":
      return parseMintTable(table, o);
    case "ynab":
      return parseYnabTable(table, o);
    case "actual":
      return parseActualTable(table, o);
    case "trades":
      return parseTradesTable(table, o);
    case "accounts":
      return parseAccountsTable(table, o);
    case "categories":
      return parseCategoriesTable(table);
    case "merchants":
      return parseMerchantsTable(table);
    case "rules":
      return parseRulesTable(table);
    default:
      throw badRequest("That format is not supported");
  }
}

export function headersOf(table: Cell[][]): string[] {
  const idx = table.findIndex((r) => r.filter((c) => String(c ?? "").trim() !== "").length >= 2);
  return (table[idx] ?? []).map((c) => String(c ?? "").trim());
}

// ------------------------------------------------------------------ review summary
export interface StagedSummary {
  format: string;
  counts: {
    transactions: number;
    trades: number;
    accounts: number;
    categories: number;
    merchants: number;
    rules: number;
  };
  dateFrom: string | null;
  dateTo: string | null;
  inMinor: string;
  outMinor: string;
  currency: string;
  /** Names the file refers to that need an account decision. "" means "the one account this file is for". */
  accountNames: { name: string; existingId: string | null; transactions: number; trades: number }[];
  newCategories: string[];
  tags: string[];
  transferLikeCount: number;
  warnings: string[];
  /** Every row the file would add, for the person to look at before anything is written (capped, see rowsTruncated). */
  rows: { date: string; payee: string; amountMinor: string; account: string }[];
  rowsTruncated: boolean;
}

/** The most rows the review screen receives; a larger file is said to be truncated, never silently cut. */
export const REVIEW_ROW_LIMIT = 5000;

export async function summarise(
  db: Db,
  householdId: string,
  viewerId: string,
  s: Staged,
): Promise<StagedSummary> {
  const names = new Map<string, { tx: number; tr: number }>();
  const bump = (n: string, k: "tx" | "tr") => {
    const e = names.get(n) ?? { tx: 0, tr: 0 };
    e[k]++;
    names.set(n, e);
  };
  for (const t of s.transactions) bump(t.account, "tx");
  for (const t of s.trades) bump(t.account, "tr");
  for (const a of s.accounts) if (!names.has(a.name)) names.set(a.name, { tx: 0, tr: 0 });

  const existing = await db.query<{ id: string; name: string }>(
    "SELECT id, name FROM accounts WHERE household_id = $1 AND NOT archived AND acct_editable(id, $2)",
    [householdId, viewerId],
  );
  const byName = new Map(existing.rows.map((r) => [r.name.toLowerCase(), r.id]));

  const cats = new Set<string>();
  const tags = new Set<string>();
  for (const t of s.transactions) {
    if (t.category) cats.add(t.category.split(":").pop()?.trim() ?? t.category);
    for (const sp of t.splits) if (sp.category) cats.add(sp.category.split(":").pop()?.trim() ?? sp.category);
    for (const g of t.tags) tags.add(g);
  }
  for (const c of s.categories) cats.add(c.name);
  const haveCats = await db.query<{ name: string }>("SELECT name FROM categories WHERE household_id = $1", [
    householdId,
  ]);
  const haveSet = new Set(haveCats.rows.map((r) => r.name.toLowerCase()));

  const dates = [...s.transactions.map((t) => t.date), ...s.trades.map((t) => t.date)].sort();
  let inMinor = 0n;
  let outMinor = 0n;
  for (const t of s.transactions) {
    if (t.amountMinor > 0n) inMinor += t.amountMinor;
    else outMinor += -t.amountMinor;
  }
  return {
    format: s.format,
    counts: {
      transactions: s.transactions.length,
      trades: s.trades.length,
      accounts: s.accounts.length,
      categories: s.categories.length,
      merchants: s.merchants.length,
      rules: s.rules.length,
    },
    rows: s.transactions.slice(0, REVIEW_ROW_LIMIT).map((t) => ({
      date: t.date,
      payee: t.payee,
      amountMinor: t.amountMinor.toString(),
      account: t.account,
    })),
    rowsTruncated: s.transactions.length > REVIEW_ROW_LIMIT,
    dateFrom: dates[0] ?? null,
    dateTo: dates[dates.length - 1] ?? null,
    inMinor: inMinor.toString(),
    outMinor: outMinor.toString(),
    currency: s.fileCurrency,
    accountNames: [...names.entries()].map(([name, c]) => ({
      name,
      existingId: name ? (byName.get(name.toLowerCase()) ?? null) : null,
      transactions: c.tx,
      trades: c.tr,
    })),
    newCategories: [...cats].filter((c) => !haveSet.has(c.toLowerCase())).sort(),
    tags: [...tags].sort(),
    transferLikeCount: s.transactions.filter((t) => t.transferTo).length,
    warnings: s.warnings,
  };
}

// ------------------------------------------------------------------ commit
export type AccountChoice = { accountId: string } | { create: true; kind?: string; currency?: string };

export interface CommitOptions {
  accountMap: Record<string, AccountChoice>;
  createCategories: boolean;
  householdCurrency: string;
  userId: string;
  filename: string;
  today: string;
  /** how many days apart a pending purchase and its statement row may be and still count as the same */
  pendingMatchDays?: number;
}

export interface CommitResult {
  batchId: string;
  transactions: number;
  duplicates: number;
  /** rows left out because the person deleted them earlier (a re-import does not bring them back) */
  deletedEarlier: number;
  /** pending purchases the statement has now posted (updated in place, not added again) */
  promoted: number;
  trades: number;
  accountsCreated: number;
  categoriesCreated: number;
  merchantsCreated: number;
  rulesCreated: number;
  openingBalances: number;
  touchedAccounts: string[];
}

const KIND_LABEL: Record<string, string> = { bank: "bank" };

export async function commitStaged(
  db: Db,
  householdId: string,
  s: Staged,
  o: CommitOptions,
): Promise<CommitResult> {
  const result: CommitResult = {
    batchId: "",
    transactions: 0,
    duplicates: 0,
    deletedEarlier: 0,
    promoted: 0,
    trades: 0,
    accountsCreated: 0,
    categoriesCreated: 0,
    merchantsCreated: 0,
    rulesCreated: 0,
    openingBalances: 0,
    touchedAccounts: [],
  };

  // ---- accounts: every name the file uses must resolve to a real account
  const stagedAccount = new Map(s.accounts.map((a) => [a.name, a]));
  const names = new Set<string>([
    ...s.transactions.map((t) => t.account),
    ...s.trades.map((t) => t.account),
    ...s.accounts.map((a) => a.name),
  ]);
  const resolved = new Map<string, { id: string; currency: string; kind: string; created: boolean }>();
  for (const name of names) {
    const choice = o.accountMap[name];
    if (!choice) {
      if (s.transactions.some((t) => t.account === name) || s.trades.some((t) => t.account === name)) {
        throw badRequest(name ? `Choose an account for "${name}"` : "Choose the account this file is for");
      }
      continue;
    }
    if ("accountId" in choice) {
      const r = await db.query<{ id: string; currency: string; kind: string }>(
        `SELECT id, trim(currency) AS currency, kind FROM accounts
          WHERE id = $1 AND household_id = $2 AND acct_editable(id, $3)`,
        [choice.accountId, householdId, o.userId],
      );
      const row = r.rows[0];
      if (!row) throw badRequest("One of the chosen accounts does not exist");
      resolved.set(name, { ...row, created: false });
    } else {
      const meta = stagedAccount.get(name);
      const kind = choice.kind ?? meta?.kind ?? "bank";
      const currency = (
        choice.currency ??
        meta?.currency ??
        s.fileCurrency ??
        o.householdCurrency
      ).toUpperCase();
      const opening = s.openingBalances.find((b) => b.account === name || (name === "" && b.account === ""));
      const earliest = [...s.transactions.filter((t) => t.account === name).map((t) => t.date)].sort()[0];
      // an OFX balance is the CLOSING balance on the statement date (I-028); the account view adds every transaction to the
      // opening balance, so the opening is the closing minus the file's own movement up to that date
      const closing = !opening && s.format === "ofx" && meta?.balanceDate ? meta : null;
      const balance = closing
        ? closing.balanceMinor -
          s.transactions
            .filter((t) => t.account === name && t.date <= (closing.balanceDate as string))
            .reduce((sum, t) => sum + t.amountMinor, 0n)
        : (opening?.amountMinor ?? meta?.balanceMinor ?? 0n);
      // opening balance sits the day before the first transaction so running balances line up
      const openingDate = opening?.date ?? (closing ? undefined : meta?.balanceDate) ?? (earliest ? earliest : (meta?.balanceDate ?? o.today));
      const ins = await db.query<{ id: string }>(
        `INSERT INTO accounts (household_id, name, kind, currency, institution, opening_balance_minor, opening_date,
                               owner_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          householdId,
          name || "Imported account",
          KIND_LABEL[kind] ?? kind,
          currency,
          meta?.institution ?? "",
          balance.toString(),
          openingDate,
          o.userId,
        ],
      );
      resolved.set(name, { id: ins.rows[0]?.id as string, currency, kind, created: true });
      result.accountsCreated++;
      if (balance !== 0n) result.openingBalances++;
    }
  }

  // ---- categories (hierarchical paths "Food:Dining")
  const catIds = new Map<string, string>(); // lowercase name -> id
  const loadCats = await db.query<{ id: string; name: string; parent_id: string | null }>(
    "SELECT id, name, parent_id FROM categories WHERE household_id = $1",
    [householdId],
  );
  for (const c of loadCats.rows) catIds.set(c.name.toLowerCase(), c.id);
  // a category is found by its place in the tree, so "Work:Dining" is not taken for an existing "Food:Dining" (O4)
  const pathKey = (parent: string | null, name: string) => `${parent ?? ""}/${name.toLowerCase()}`;
  const byPath = new Map<string, string>(loadCats.rows.map((c) => [pathKey(c.parent_id, c.name), c.id]));
  const ensureCategory = async (path: string, kind: "income" | "expense"): Promise<string | null> => {
    const parts = path
      .split(":")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return null;
    let parentId: string | null = null;
    let id: string | null = null;
    for (const part of parts) {
      const key = part.toLowerCase();
      // a bare name still finds an existing category wherever it sits; a path is followed branch by branch
      id = byPath.get(pathKey(parentId, part)) ?? (parts.length === 1 ? (catIds.get(key) ?? null) : null);
      if (!id) {
        if (!o.createCategories) return null;
        const ins: { rows: { id: string }[] } = await db.query(
          "INSERT INTO categories (household_id, name, kind, parent_id) VALUES ($1,$2,$3,$4) RETURNING id",
          [householdId, part.slice(0, 60), kind, parentId],
        );
        id = ins.rows[0]?.id as string;
        byPath.set(pathKey(parentId, part), id);
        if (!catIds.has(key)) catIds.set(key, id);
        result.categoriesCreated++;
      }
      parentId = id;
    }
    return id;
  };
  // categories listed explicitly come first so their parents and colours are respected
  const pending = [...s.categories];
  for (let guard = 0; pending.length > 0 && guard < 5; guard++) {
    for (let i = pending.length - 1; i >= 0; i--) {
      const c = pending[i] as Staged["categories"][number];
      if (catIds.has(c.name.toLowerCase())) {
        pending.splice(i, 1);
        continue;
      }
      const parent = c.parent ? catIds.get(c.parent.toLowerCase()) : null;
      if (c.parent && !parent) continue; // parent comes in a later pass
      const ins = await db.query<{ id: string }>(
        `INSERT INTO categories (household_id, name, kind, parent_id, color)
         VALUES ($1,$2,$3,$4,COALESCE(NULLIF($5,''),'#64748b')) RETURNING id`,
        [householdId, c.name.slice(0, 60), c.kind, parent ?? null, c.color],
      );
      catIds.set(c.name.toLowerCase(), ins.rows[0]?.id as string);
      byPath.set(pathKey(parent ?? null, c.name), ins.rows[0]?.id as string);
      result.categoriesCreated++;
      pending.splice(i, 1);
    }
  }

  // ---- merchants
  for (const m of s.merchants) {
    const ins = await db.query(
      `INSERT INTO merchants (household_id, name, website_url, color) VALUES ($1,$2,$3,COALESCE(NULLIF($4,''),'#6471eb'))
       ON CONFLICT DO NOTHING`,
      [householdId, m.name.slice(0, 100), m.websiteUrl.slice(0, 200), m.color],
    );
    result.merchantsCreated += ins.rowCount ?? 0;
  }

  // ---- tags
  const tagIds = new Map<string, string>();
  const allTags = new Set(s.transactions.flatMap((t) => t.tags));
  for (const t of allTags) {
    const name = t.slice(0, 40);
    const ins = await db.query<{ id: string }>(
      `INSERT INTO tags (household_id, name) VALUES ($1,$2)
       ON CONFLICT (household_id, lower(name)) DO UPDATE SET name = tags.name RETURNING id`,
      [householdId, name],
    );
    tagIds.set(t, ins.rows[0]?.id as string);
  }

  // ---- batch
  const firstAccount = [...resolved.values()][0]?.id ?? null;
  // a staged file carries no running balance per row, so it is never "verified"; it still records the period it covers
  // (the earliest and latest date in the file), which the continuity check uses
  const days = [...s.transactions.map((t) => t.date), ...s.trades.map((t) => t.date)].sort();
  const batch = await db.query<{ id: string }>(
    `INSERT INTO import_batches (household_id, account_id, filename, row_count, imported_count, skipped_count, created_by, format,
                                verification, period_from, period_to)
     VALUES ($1,$2,$3,$4,0,0,$5,$6,'unverified',$7,$8) RETURNING id`,
    [householdId, firstAccount, o.filename, s.transactions.length + s.trades.length, o.userId, s.format, days[0] ?? null, days[days.length - 1] ?? null],
  );
  result.batchId = batch.rows[0]?.id as string;

  // ---- transactions
  const byAccount = new Map<string, StagedTransaction[]>();
  for (const t of s.transactions) {
    const list = byAccount.get(t.account) ?? [];
    list.push(t);
    byAccount.set(t.account, list);
  }
  const touched = new Set<string>();
  for (const [name, allTxs] of byAccount) {
    const acct = resolved.get(name);
    if (!acct) continue;
    touched.add(acct.id);
    // keys: a source-provided id when there is one, else the same content key the statement import uses
    const rows: ImportRow[] = allTxs.map((t, i) => ({
      line: i + 1,
      date: t.date,
      description: t.payee,
      reference: t.memo,
      amountMinor: t.amountMinor,
      balanceMinor: null,
    }));
    const contentKeys = rowKeys(rows);
    const allKeys = allTxs.map((t, i) => (t.externalId ? `ext:${t.externalId}` : (contentKeys[i] as string)));

    // a purchase entered earlier as pending is the same event as its statement row: post it, do not add it again
    const absorbed = await promotePending(
      db,
      householdId,
      acct.id,
      allTxs.map((t, i) => ({
        key: allKeys[i] as string,
        date: t.date,
        amountMinor: t.amountMinor,
        text: `${t.payee} ${t.memo}`.trim(),
      })),
      result.batchId,
      o.pendingMatchDays ?? 4,
    );
    result.promoted += absorbed.size;
    const gone = await db.query<{ external_key: string }>(
      "SELECT external_key FROM transaction_tombstones WHERE account_id = $1 AND external_key = ANY($2::text[])",
      [acct.id, allKeys],
    );
    const deleted = new Set(gone.rows.map((r) => r.external_key));
    const live = allTxs
      .map((_, i) => i)
      .filter((i) => !absorbed.has(allKeys[i] as string))
      .filter((i) => {
        if (!deleted.has(allKeys[i] as string)) return true;
        result.deletedEarlier++;
        return false;
      });
    const txs = live.map((i) => allTxs[i] as StagedTransaction);
    const keys = live.map((i) => allKeys[i] as string);

    // categories for each row (a category's kind follows the sign of its first use)
    const catFor: (string | null)[] = [];
    for (const t of txs) {
      catFor.push(
        t.category ? await ensureCategory(t.category, t.amountMinor >= 0n ? "income" : "expense") : null,
      );
    }
    const ins = await db.query<{ id: string; external_key: string }>(
      `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, notes, category_id,
                                 categorized_by, external_key, import_batch_id, created_by, locked_attrs)
       SELECT $1, $2, d, a::bigint, left(p, 200), left(m, 500), left(n, 2000), c, CASE WHEN c IS NULL THEN '' ELSE 'user' END,
              k, $10, $11, CASE WHEN c IS NULL THEN '{}'::text[] ELSE ARRAY['category'] END
         FROM unnest($3::date[], $4::text[], $5::text[], $6::text[], $7::text[], $8::uuid[], $9::text[]) AS t(d, a, p, m, n, c, k)
       ON CONFLICT (account_id, external_key) WHERE external_key IS NOT NULL DO NOTHING
       RETURNING id, external_key`,
      [
        householdId,
        acct.id,
        txs.map((t) => t.date),
        txs.map((t) => t.amountMinor.toString()),
        txs.map((t) => t.payee),
        txs.map((t) => t.memo),
        txs.map((t) => t.notes),
        catFor,
        keys,
        result.batchId,
        o.userId,
      ],
    );
    result.transactions += ins.rowCount ?? 0;
    result.duplicates += txs.length - (ins.rowCount ?? 0);

    const idByKey = new Map(ins.rows.map((r) => [r.external_key, r.id]));
    for (let i = 0; i < txs.length; i++) {
      const id = idByKey.get(keys[i] as string);
      const t = txs[i] as StagedTransaction;
      if (!id) continue;
      const tg = t.tags.map((x) => tagIds.get(x)).filter((x): x is string => !!x);
      if (tg.length > 0) {
        await db.query(
          "INSERT INTO transaction_tags (transaction_id, tag_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING",
          [id, tg],
        );
        await db.query(
          "UPDATE transactions SET locked_attrs = array_append(locked_attrs, 'tags') WHERE id = $1 AND NOT ('tags' = ANY(locked_attrs))",
          [id],
        );
      }
      if (t.splits.length >= 2) {
        const parts: { amount: string; cat: string | null; memo: string }[] = [];
        for (const sp of t.splits) {
          parts.push({
            amount: sp.amountMinor.toString(),
            cat: sp.category
              ? await ensureCategory(sp.category, sp.amountMinor >= 0n ? "income" : "expense")
              : null,
            memo: sp.memo,
          });
        }
        await db.query("UPDATE transactions SET is_split = true WHERE id = $1", [id]);
        await db.query(
          `INSERT INTO transaction_splits (transaction_id, amount_minor, category_id, memo)
           SELECT $1, a::bigint, c, left(m, 200) FROM unnest($2::text[], $3::uuid[], $4::text[]) AS t(a, c, m)`,
          [id, parts.map((p) => p.amount), parts.map((p) => p.cat), parts.map((p) => p.memo)],
        );
      }
    }
  }

  // ---- trades
  if (s.trades.length > 0) {
    const secIds = new Map<string, string>();
    const accountsWithTrades = new Set<string>();
    for (const t of s.trades) {
      const acct = resolved.get(t.account);
      if (!acct) continue;
      if (acct.currency !== t.currency && t.currency) {
        throw badRequest(
          `${t.ticker} is in ${t.currency} but ${t.account || "the account"} is in ${acct.currency}`,
        );
      }
      let secId = secIds.get(t.ticker.toUpperCase());
      if (!secId) {
        // the ISIN names a security exactly; the ticker is only what one broker calls it
        const isin = t.isin ?? "";
        const byIsin = isin
          ? await db.query<{ id: string }>("SELECT id FROM securities WHERE household_id = $1 AND isin = $2 LIMIT 1", [householdId, isin])
          : null;
        const found =
          byIsin && byIsin.rows.length > 0
            ? byIsin
            : await db.query<{ id: string }>(
                "SELECT id FROM securities WHERE household_id = $1 AND upper(ticker) = upper($2) ORDER BY exchange LIMIT 1",
                [householdId, t.ticker],
              );
        secId = found.rows[0]?.id;
        if (secId && isin)
          await db.query("UPDATE securities SET isin = $2 WHERE id = $1 AND isin = ''", [secId, isin]);
        if (!secId) {
          const ins = await db.query<{ id: string }>(
            "INSERT INTO securities (household_id, ticker, name, currency, isin) VALUES ($1,$2,$3,$4,$5) RETURNING id",
            [householdId, t.ticker.slice(0, 30), t.name.slice(0, 100), acct.currency, isin],
          );
          secId = ins.rows[0]?.id as string;
        }
        secIds.set(t.ticker.toUpperCase(), secId);
      }
      const qty = parseDecimal(t.qty, { allowNegative: true }) as bigint;
      const price = parseDecimal(t.price) as bigint;
      const gross = valueMinor(qty < 0n ? -qty : qty, price, acct.currency);
      const cash = qty > 0n ? -(gross + t.feeMinor) : gross - t.feeMinor;
      await db.query(
        `INSERT INTO trades (household_id, account_id, security_id, trade_date, qty, price, fee_minor, cash_minor,
                             settles_cash, activity, created_by, import_batch_id)
         VALUES ($1,$2,$3,$4,$5::numeric,$6::numeric,$7,$8,true,$9,$10,$11)`,
        [
          householdId,
          acct.id,
          secId,
          t.date,
          formatDecimal(qty),
          formatDecimal(price),
          t.feeMinor.toString(),
          cash.toString(),
          qty > 0n ? "Buy" : "Sell",
          o.userId,
          result.batchId,
        ],
      );
      await db.query(
        `INSERT INTO security_prices (security_id, price_date, price, source) VALUES ($1,$2,$3::numeric,'import')
         ON CONFLICT (security_id, price_date) DO NOTHING`,
        [secId, t.date, formatDecimal(price)],
      );
      accountsWithTrades.add(acct.id);
      result.trades++;
    }
    for (const accountId of accountsWithTrades) {
      const [trades, splits] = await Promise.all([
        loadTrades(db, householdId, accountId),
        loadSplits(db, householdId),
      ]);
      const bad = firstNegativePosition(trades, splits);
      if (bad)
        throw badRequest(
          `These trades would leave a holding below zero on ${bad.date}: a sale needs units bought before it`,
        );
      touched.add(accountId);
    }
  }

  // ---- rules, by name
  for (const r of s.rules) {
    const resolvedRule = await resolveRule(db, householdId, r.conditions, r.actions, catIds);
    if (!resolvedRule) continue;
    const problem = validateRuleShape(resolvedRule.conditions as never, resolvedRule.actions as never);
    if (problem) continue;
    await db.query(
      `INSERT INTO rules (household_id, name, priority, active, conditions, actions, stop_processing, effective_date)
       VALUES ($1,$2,100,$3,$4,$5,$6,$7)`,
      [
        householdId,
        r.name.slice(0, 100),
        r.active,
        JSON.stringify(resolvedRule.conditions),
        JSON.stringify(resolvedRule.actions),
        r.stopProcessing,
        r.effectiveDate,
      ],
    );
    result.rulesCreated++;
  }

  await db.query("UPDATE import_batches SET imported_count = $2, skipped_count = $3 WHERE id = $1", [
    result.batchId,
    result.transactions + result.trades + result.promoted,
    result.duplicates,
  ]);
  result.touchedAccounts = [...touched];
  for (const id of result.touchedAccounts) await refreshHoldings(db, householdId, id, o.today);
  return result;
}

interface Conds {
  match: "all" | "any";
  items: unknown[];
}

/** Rules travel by name (so they survive moving between installs); turn names back into ids. */
async function resolveRule(
  db: Db,
  householdId: string,
  conditions: unknown,
  actions: unknown,
  catIds: Map<string, string>,
): Promise<{ conditions: Conds; actions: { type: string }[] } | null> {
  const nameToId = async (table: "merchants" | "tags" | "accounts", name: string): Promise<string | null> => {
    const r = await db.query<{ id: string }>(
      `SELECT id FROM ${table} WHERE household_id = $1 AND lower(name) = lower($2) LIMIT 1`,
      [householdId, name],
    );
    return r.rows[0]?.id ?? null;
  };
  const fixCond = async (c: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
    if (Array.isArray(c.items)) {
      const items: Record<string, unknown>[] = [];
      for (const i of c.items) {
        const f = await fixCond(i as Record<string, unknown>);
        if (!f) return null;
        items.push(f);
      }
      return { ...c, items };
    }
    const field = String(c.field);
    if (["category", "merchant", "tag", "account"].includes(field) && typeof c.valueName === "string") {
      let id: string | null = null;
      if (field === "category") id = catIds.get(c.valueName.toLowerCase()) ?? null;
      else
        id = await nameToId(
          field === "merchant" ? "merchants" : field === "tag" ? "tags" : "accounts",
          c.valueName,
        );
      if (!id) return null;
      const { valueName: _v, ...rest } = c;
      return { ...rest, value: id };
    }
    return c;
  };
  const cond = conditions as Conds;
  if (!cond || !Array.isArray(cond.items)) return null;
  const fixed = await fixCond(cond as unknown as Record<string, unknown>);
  if (!fixed) return null;
  const acts: { type: string }[] = [];
  for (const a of (actions as Record<string, unknown>[]) ?? []) {
    const t = String(a.type);
    if (t === "set_category") {
      const id =
        typeof a.categoryName === "string"
          ? catIds.get(a.categoryName.toLowerCase())
          : (a.categoryId as string | undefined);
      if (!id) return null;
      acts.push({ type: t, categoryId: id } as never);
    } else if (t === "add_tags") {
      const ids: string[] = [];
      for (const n of (a.tagNames as string[]) ?? []) {
        const id = await nameToId("tags", n);
        if (!id) return null;
        ids.push(id);
      }
      acts.push({ type: t, tagIds: ids } as never);
    } else if (t === "set_merchant") {
      const id = typeof a.merchantName === "string" ? await nameToId("merchants", a.merchantName) : null;
      if (!id) return null;
      acts.push({ type: t, merchantId: id } as never);
    } else acts.push(a as never);
  }
  return { conditions: fixed as unknown as Conds, actions: acts };
}

export { detectTableFormat, emptyStaged, parseOfx, parsePdfStatementText, parseQif };
