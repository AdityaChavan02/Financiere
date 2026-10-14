/**
 * One-time (and safely repeatable) migration of accounts, categories and transactions from a Sure
 * database into a Financer household.
 *
 *  - Reads the source in a READ ONLY transaction; it can never change Sure's data.
 *  - Writes only to the target household named by email. Re-running skips what was already imported
 *    (the `import_map` table), so it is also the way to top up with newer transactions.
 *  - Prints and returns COUNTS only; no names, payees or amounts are ever logged.
 *  - Sign convention: Sure stores outflows as positive amounts; Financer stores outflows as negative.
 *    So  financer_amount = -sure_amount.  Liabilities (cards, loans) are negative balances in Financer.
 *  - Opening balance is solved, not copied: opening = (Sure's current balance, signed) - (sum of imported
 *    transactions), so every account ends on exactly the balance Sure shows today.
 */
import { exponentOf } from "@financer/core";
import type pg from "pg";
import { withTransaction } from "./db.js";

export interface MigrationOptions {
  /** Financer connection (writes). */
  target: pg.Pool;
  /** Sure connection (read only). */
  source: pg.Pool;
  /** Schema holding Sure's tables. Default "public". */
  sureSchema?: string;
  /** Email of an existing Financer user; their household receives the data. */
  email: string;
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface MigrationSummary {
  dryRun: boolean;
  accounts: { found: number; created: number; alreadyImported: number };
  categories: { found: number; created: number; alreadyImported: number };
  transactions: { found: number; created: number; alreadyImported: number; transfers: number };
  balanceCheck: { accounts: number; mismatches: number };
}

const KIND_BY_TYPE: Record<string, string> = {
  Depository: "bank",
  CreditCard: "credit_card",
  Loan: "loan",
  Investment: "investment",
  Crypto: "investment",
  Property: "property",
  Vehicle: "other",
  OtherAsset: "other",
  OtherLiability: "loan",
};

interface SureAccount {
  id: string;
  name: string;
  accountable_type: string;
  subtype: string | null;
  classification: string;
  currency: string;
  balance: string;
  institution_name: string | null;
  disabled_at: string | null;
}

/** Decimal string -> minor units, rounding half away from zero, without floating point. */
export function decimalToMinor(value: string, currency: string): bigint {
  const exp = exponentOf(currency);
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) throw new Error(`Unreadable amount: ${value}`);
  const [, sign = "", whole = "0", frac = ""] = m;
  const padded = (frac + "0".repeat(exp + 1)).slice(0, exp + 1);
  let minor = BigInt(whole) * 10n ** BigInt(exp) + (exp === 0 ? 0n : BigInt(padded.slice(0, exp)));
  const next = Number(padded[exp] ?? "0");
  if (next >= 5) minor += 1n;
  return sign === "-" ? -minor : minor;
}

export async function migrateFromSure(opts: MigrationOptions): Promise<MigrationSummary> {
  const { target, source } = opts;
  const schema = opts.sureSchema ?? "public";
  if (!/^[a-z_][a-z0-9_]*$/i.test(schema)) throw new Error("Invalid schema name");
  const T = (t: string) => `"${schema}"."${t}"`;
  const log = opts.log ?? (() => undefined);
  const summary: MigrationSummary = {
    dryRun: !!opts.dryRun,
    accounts: { found: 0, created: 0, alreadyImported: 0 },
    categories: { found: 0, created: 0, alreadyImported: 0 },
    transactions: { found: 0, created: 0, alreadyImported: 0, transfers: 0 },
    balanceCheck: { accounts: 0, mismatches: 0 },
  };

  const who = await target.query<{ household_id: string; user_id: string }>(
    "SELECT household_id, id AS user_id FROM users WHERE lower(email) = lower($1) AND NOT disabled",
    [opts.email],
  );
  const hh = who.rows[0];
  if (!hh)
    throw new Error(
      "No Financer user with that email. Create your household in the app first, then run this again.",
    );
  const householdId = hh.household_id;

  const sc = await source.connect();
  try {
    await sc.query("BEGIN READ ONLY");

    // ---- read source ----------------------------------------------------------------------------
    const accounts = (
      await sc.query<SureAccount>(
        `SELECT id, name, accountable_type, subtype, classification, currency, balance::text AS balance,
                institution_name, disabled_at::text AS disabled_at
           FROM ${T("accounts")} ORDER BY created_at`,
      )
    ).rows;
    const categories = (
      await sc.query<{
        id: string;
        name: string;
        color: string | null;
        parent_id: string | null;
        inflow: string;
        outflow: string;
      }>(
        `SELECT c.id, c.name, c.color, c.parent_id,
                count(*) FILTER (WHERE e.amount < 0)::text AS inflow,
                count(*) FILTER (WHERE e.amount > 0)::text AS outflow
           FROM ${T("categories")} c
           LEFT JOIN ${T("transactions")} t ON t.category_id = c.id
           LEFT JOIN ${T("entries")} e ON e.entryable_id = t.id AND e.entryable_type = 'Transaction'
          GROUP BY c.id, c.name, c.color, c.parent_id ORDER BY c.created_at`,
      )
    ).rows;
    const txs = (
      await sc.query<{
        id: string;
        account_id: string;
        date: string;
        amount: string;
        currency: string;
        name: string;
        notes: string | null;
        category_id: string | null;
        kind: string | null;
        transfer_id: string | null;
      }>(
        `SELECT e.id, e.account_id, to_char(e.date,'YYYY-MM-DD') AS date, e.amount::text AS amount, e.currency,
                e.name, e.notes, t.category_id, t.kind, t.transfer_id
           FROM ${T("entries")} e
           JOIN ${T("transactions")} t ON t.id = e.entryable_id
          WHERE e.entryable_type = 'Transaction'
          ORDER BY e.date, e.created_at, e.id`,
      )
    ).rows;
    const transfers = (
      await sc.query<{ id: string; inflow: string; outflow: string }>(
        `SELECT id, inflow_transaction_id::text AS inflow, outflow_transaction_id::text AS outflow FROM ${T("transfers")}`,
      )
    ).rows;
    await sc.query("COMMIT");

    summary.accounts.found = accounts.length;
    summary.categories.found = categories.length;
    summary.transactions.found = txs.length;
    log(`source: ${accounts.length} accounts, ${categories.length} categories, ${txs.length} transactions`);

    // sure transaction id (entryable) -> transfer group
    const groupOfTx = new Map<string, string>();
    const entryIdByTxId = new Map<string, string>();
    {
      const links = await source.query<{ entry_id: string; tx_id: string }>(
        `SELECT e.id::text AS entry_id, e.entryable_id::text AS tx_id FROM ${T("entries")} e WHERE e.entryable_type = 'Transaction'`,
      );
      for (const l of links.rows) entryIdByTxId.set(l.tx_id, l.entry_id);
    }
    for (const tr of transfers) {
      const a = entryIdByTxId.get(tr.inflow);
      const b = entryIdByTxId.get(tr.outflow);
      if (a) groupOfTx.set(a, tr.id);
      if (b) groupOfTx.set(b, tr.id);
    }

    if (opts.dryRun) {
      summary.transactions.transfers = groupOfTx.size;
      const have = await target.query<{ entity: string; n: string }>(
        "SELECT entity, count(*)::text AS n FROM import_map WHERE household_id = $1 AND source = 'sure' GROUP BY entity",
        [householdId],
      );
      const n = (e: string) => Number(have.rows.find((r) => r.entity === e)?.n ?? 0);
      summary.accounts.alreadyImported = n("account");
      summary.categories.alreadyImported = n("category");
      summary.transactions.alreadyImported = n("transaction");
      return summary;
    }

    // ---- write target (one transaction: all or nothing) ---------------------------------------
    await withTransaction(target, async (db) => {
      const mapped = async (entity: string): Promise<Map<string, string>> => {
        const r = await db.query<{ source_id: string; target_id: string }>(
          "SELECT source_id, target_id FROM import_map WHERE household_id = $1 AND source = 'sure' AND entity = $2",
          [householdId, entity],
        );
        return new Map(r.rows.map((x) => [x.source_id, x.target_id]));
      };
      const remember = async (entity: string, sourceId: string, targetId: string) => {
        await db.query(
          "INSERT INTO import_map (household_id, source, entity, source_id, target_id) VALUES ($1,'sure',$2,$3,$4) ON CONFLICT DO NOTHING",
          [householdId, entity, sourceId, targetId],
        );
      };

      // categories (two passes so parents exist first)
      const catMap = await mapped("category");
      const existingNames = new Map(
        (
          await db.query<{ id: string; name: string }>(
            "SELECT id, name FROM categories WHERE household_id = $1",
            [householdId],
          )
        ).rows.map((r) => [r.name.toLowerCase(), r.id]),
      );
      for (const c of categories) {
        if (catMap.has(c.id)) {
          summary.categories.alreadyImported++;
          continue;
        }
        const kind = Number(c.inflow) > Number(c.outflow) ? "income" : "expense";
        const color = /^#[0-9a-fA-F]{6}$/.test(c.color ?? "") ? (c.color as string) : "#64748b";
        const existing = existingNames.get(c.name.toLowerCase());
        let id = existing;
        if (!id) {
          const ins = await db.query<{ id: string }>(
            "INSERT INTO categories (household_id, name, kind, color) VALUES ($1,$2,$3,$4) RETURNING id",
            [householdId, c.name.slice(0, 60), kind, color],
          );
          id = ins.rows[0]?.id as string;
          existingNames.set(c.name.toLowerCase(), id);
          summary.categories.created++;
        }
        catMap.set(c.id, id);
        await remember("category", c.id, id);
      }
      for (const c of categories) {
        if (c.parent_id && catMap.has(c.id) && catMap.has(c.parent_id)) {
          await db.query(
            "UPDATE categories SET parent_id = $1 WHERE id = $2 AND household_id = $3 AND parent_id IS NULL",
            [catMap.get(c.parent_id), catMap.get(c.id), householdId],
          );
        }
      }

      // accounts
      const acctMap = await mapped("account");
      const acctInfo = new Map<string, SureAccount>();
      for (const a of accounts) {
        acctInfo.set(a.id, a);
        if (acctMap.has(a.id)) {
          summary.accounts.alreadyImported++;
          continue;
        }
        const kind = KIND_BY_TYPE[a.accountable_type] ?? "other";
        const first = txs.find((t) => t.account_id === a.id);
        const openingDate = first ? first.date : new Date().toLocaleDateString("en-CA");
        const ins = await db.query<{ id: string }>(
          `INSERT INTO accounts (household_id, name, kind, currency, institution, opening_balance_minor, opening_date, archived)
           VALUES ($1,$2,$3,$4,$5,0,$6,$7) RETURNING id`,
          [
            householdId,
            a.name.slice(0, 80),
            kind,
            a.currency.toUpperCase(),
            (a.institution_name ?? "").slice(0, 80),
            openingDate,
            a.disabled_at !== null,
          ],
        );
        const id = ins.rows[0]?.id as string;
        acctMap.set(a.id, id);
        await remember("account", a.id, id);
        summary.accounts.created++;
      }

      // transactions
      const txMap = await mapped("transaction");
      const groupIds = new Map<string, string>(); // sure transfer id -> financer uuid
      const rows = {
        account: [] as string[],
        date: [] as string[],
        amount: [] as string[],
        payee: [] as string[],
        memo: [] as string[],
        category: [] as (string | null)[],
        transfer: [] as boolean[],
        group: [] as (string | null)[],
        key: [] as string[],
        source: [] as string[],
      };
      for (const t of txs) {
        if (txMap.has(t.id)) {
          summary.transactions.alreadyImported++;
          continue;
        }
        const accountId = acctMap.get(t.account_id);
        if (!accountId) continue;
        const sureGroup = groupOfTx.get(t.id);
        let group: string | null = null;
        if (sureGroup) {
          if (!groupIds.has(sureGroup))
            groupIds.set(
              sureGroup,
              (await db.query<{ g: string }>("SELECT gen_random_uuid() AS g")).rows[0]?.g as string,
            );
          group = groupIds.get(sureGroup) as string;
        }
        const isTransfer = group !== null || (t.kind !== null && t.kind !== "standard");
        rows.account.push(accountId);
        rows.date.push(t.date);
        rows.amount.push((-decimalToMinor(t.amount, t.currency)).toString());
        rows.payee.push(t.name.slice(0, 200));
        rows.memo.push((t.notes ?? "").slice(0, 500));
        rows.category.push(t.category_id ? (catMap.get(t.category_id) ?? null) : null);
        rows.transfer.push(isTransfer);
        rows.group.push(group);
        rows.key.push(`sure:${t.id}`);
        rows.source.push(t.id);
      }
      const CHUNK = 5000;
      for (let i = 0; i < rows.key.length; i += CHUNK) {
        const s = (a: unknown[]) => a.slice(i, i + CHUNK);
        const res = await db.query<{ external_key: string; id: string }>(
          `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, category_id,
                                     is_transfer, transfer_group, external_key, categorized_by, created_by)
           SELECT $1, a, d, m::bigint, p, mo, c, tr, g, k, CASE WHEN c IS NULL THEN '' ELSE 'user' END, $2
             FROM unnest($3::uuid[], $4::date[], $5::text[], $6::text[], $7::text[], $8::uuid[], $9::bool[], $10::uuid[], $11::text[])
                  AS t(a, d, m, p, mo, c, tr, g, k)
           ON CONFLICT (account_id, external_key) WHERE external_key IS NOT NULL DO NOTHING
           RETURNING external_key, id`,
          [
            householdId,
            hh.user_id,
            s(rows.account),
            s(rows.date),
            s(rows.amount),
            s(rows.payee),
            s(rows.memo),
            s(rows.category),
            s(rows.transfer),
            s(rows.group),
            s(rows.key),
          ],
        );
        summary.transactions.created += res.rowCount ?? 0;
        if ((res.rowCount ?? 0) > 0) {
          await db.query(
            `INSERT INTO import_map (household_id, source, entity, source_id, target_id)
             SELECT $1, 'sure', 'transaction', replace(k, 'sure:', ''), i
               FROM unnest($2::text[], $3::uuid[]) AS t(k, i) ON CONFLICT DO NOTHING`,
            [householdId, res.rows.map((r) => r.external_key), res.rows.map((r) => r.id)],
          );
        }
      }
      summary.transactions.transfers = groupIds.size;

      // opening balances: solve so each account ends on Sure's current balance
      for (const [sureId, id] of acctMap) {
        const a = acctInfo.get(sureId);
        if (!a) continue;
        const exp = decimalToMinor(a.balance, a.currency);
        const isLiability = a.classification === "liability";
        const desired = isLiability ? -exp : exp;
        const sum = await db.query<{ total: string; first: string | null }>(
          "SELECT COALESCE(sum(amount_minor),0)::text AS total, to_char(min(posted_on),'YYYY-MM-DD') AS first FROM transactions WHERE account_id = $1",
          [id],
        );
        const total = BigInt(sum.rows[0]?.total ?? "0");
        const opening = desired - total;
        await db.query("UPDATE accounts SET opening_balance_minor = $1 WHERE id = $2 AND household_id = $3", [
          opening.toString(),
          id,
          householdId,
        ]);
        // verify: opening + sum = desired
        const check = await db.query<{ balance: string }>(
          "SELECT (a.opening_balance_minor + COALESCE(t.total_minor,0))::text AS balance FROM accounts a LEFT JOIN account_totals t ON t.account_id = a.id WHERE a.id = $1",
          [id],
        );
        summary.balanceCheck.accounts++;
        if (BigInt(check.rows[0]?.balance ?? "0") !== desired) summary.balanceCheck.mismatches++;
      }
    });
    log(
      `target: ${summary.accounts.created} accounts, ${summary.categories.created} categories, ${summary.transactions.created} transactions created ` +
        `(${summary.transactions.alreadyImported} already there); balances checked: ${summary.balanceCheck.accounts}, mismatches: ${summary.balanceCheck.mismatches}`,
    );
    return summary;
  } catch (err) {
    try {
      await sc.query("ROLLBACK");
    } catch {
      /* already closed */
    }
    throw err;
  } finally {
    sc.release();
  }
}
