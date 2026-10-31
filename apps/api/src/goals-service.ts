/**
 * Goal read-model: turns goal rows, their linked accounts and recent activity into the figures a person
 * sees (how much is set aside, what is left, whether the pace reaches the date).
 */

import {
  backingShare,
  exponentOf,
  goalProgress,
  goalStatus,
  medianMinor,
  PLEDGE_DATE_TOLERANCE_DAYS,
  paceMinor,
  pledgeAmountMatches,
  requiredMonthlyMinor,
} from "@financer/core";
import type pg from "pg";
import { marketGainByAccount } from "./investments-service.js";
import { loadHouseholdSettings } from "./settings-service.js";

type Db = Pick<pg.Pool, "query">;

interface GoalRow {
  id: string;
  name: string;
  kind: "one_off" | "maintained";
  state: "active" | "paused" | "completed" | "archived";
  currency: string;
  target_minor: string;
  target_date: string | null;
  target_mode: "fixed" | "months_of_expenses";
  target_months: number | null;
  progress_basis: string;
  consumed_minor: string;
  completed_minor: string | null;
  completed_at: string | null;
  color: string;
  icon: string;
  notes: string;
}

export const RELEASED = new Set(["completed", "archived"]);

/**
 * Median monthly spending over the household's recent complete months, in minor units (positive).
 * Money put into investments is saving, not a cost of living, so it is left out.
 */
export async function medianMonthlyExpense(
  db: Db,
  householdId: string,
  today: string,
  months: number,
): Promise<bigint> {
  const { rows } = await db.query<{ spend: string }>(
    `SELECT (-sum(l.amount_minor))::text AS spend
       FROM analytics_lines l JOIN transactions t ON t.id = l.transaction_id
      WHERE l.household_id = $1 AND l.amount_minor < 0 AND t.kind <> 'investment_contribution'
        AND l.posted_on >= (date_trunc('month', $2::date) - make_interval(months => $3::int))::date
        AND l.posted_on <  date_trunc('month', $2::date)::date
      GROUP BY date_trunc('month', l.posted_on)`,
    [householdId, today, months],
  );
  return medianMinor(rows.map((r) => BigInt(r.spend)));
}

export interface GoalView {
  id: string;
  name: string;
  kind: string;
  state: string;
  currency: string;
  targetMinor: string;
  targetDate: string | null;
  targetMode: string;
  targetMonths: number | null;
  progressBasis: string;
  consumedMinor: string;
  completedMinor: string | null;
  color: string;
  icon: string;
  notes: string;
  accounts: { accountId: string; name: string; allocatedMinor: string | null; backingMinor: string }[];
  backingMinor: string;
  progressMinor: string;
  remainingMinor: string;
  percent: number;
  requiredMonthlyMinor: string | null;
  paceMinor: string;
  status: string;
  openPledges: { id: string; accountId: string; kind: string; amountMinor: string; expiresAt: string }[];
}

export async function loadGoals(
  db: Db,
  householdId: string,
  today: string,
  onlyId?: string,
  /** Hide goals that touch an account this person may not see. Null = the system (no filter). */
  viewerId: string | null = null,
): Promise<GoalView[]> {
  const cfg = await loadHouseholdSettings(db, householdId);
  const goals = await db.query<GoalRow>(
    `SELECT id, name, kind, state, trim(currency) AS currency, target_minor::text, to_char(target_date,'YYYY-MM-DD') AS target_date,
            target_mode, target_months, progress_basis, consumed_minor::text, completed_minor::text,
            completed_at::text, color, icon, notes
       FROM goals g WHERE g.household_id = $1 ${onlyId ? "AND g.id = $2" : ""}
        AND NOT EXISTS (SELECT 1 FROM goal_accounts ga
                         WHERE ga.goal_id = g.id AND NOT ($${onlyId ? 3 : 2}::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($${onlyId ? 3 : 2}::uuid))))
      ORDER BY CASE state WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END, lower(name)`,
    onlyId ? [householdId, onlyId, viewerId] : [householdId, viewerId],
  );
  if (goals.rows.length === 0) return [];

  const links = await db.query<{
    goal_id: string;
    account_id: string;
    allocated_minor: string | null;
    name: string;
    currency: string;
    balance_minor: string;
    kind: string;
    goal_state: string;
  }>(
    `SELECT ga.goal_id, ga.account_id, ga.allocated_minor::text, a.name, trim(a.currency) AS currency,
            b.balance_minor::text, a.kind, g.state AS goal_state
       FROM goal_accounts ga
       JOIN goals g ON g.id = ga.goal_id
       JOIN accounts a ON a.id = ga.account_id
       JOIN account_balances b ON b.account_id = a.id
      WHERE g.household_id = $1`,
    [householdId],
  );

  // every active goal's fixed earmarks, to share an account fairly
  const pooled = await db.query<{ account_id: string; goal_id: string; allocated_minor: string }>(
    `SELECT ga.account_id, ga.goal_id, ga.allocated_minor::text
       FROM goal_accounts ga JOIN goals g ON g.id = ga.goal_id
      WHERE g.household_id = $1 AND g.state NOT IN ('completed','archived') AND ga.allocated_minor IS NOT NULL`,
    [householdId],
  );

  const accountIds = [...new Set(links.rows.map((l) => l.account_id))];
  const pace = accountIds.length
    ? await db.query<{ account_id: string; net: string }>(
        `SELECT account_id, sum(amount_minor)::text AS net FROM transactions
          WHERE household_id = $1 AND account_id = ANY($2::uuid[]) AND NOT excluded
            AND posted_on >= $3::date - $4::int AND posted_on <= $3::date
          GROUP BY account_id`,
        [householdId, accountIds, today, cfg.goalPaceDays],
      )
    : { rows: [] as { account_id: string; net: string }[] };
  const netByAccount = new Map(pace.rows.map((r) => [r.account_id, BigInt(r.net)]));

  // goals that count only money put in (not market movement) read investment balances net of gains
  const needsGain = new Set(
    goals.rows
      .filter((g) => g.progress_basis === "contributions")
      .flatMap((g) =>
        links.rows.filter((l) => l.goal_id === g.id && l.kind === "investment").map((l) => l.account_id),
      ),
  );
  const gains = await marketGainByAccount(db, householdId, [...needsGain], today);

  const pledges = await db.query<{
    id: string;
    goal_id: string;
    account_id: string;
    kind: string;
    amount_minor: string;
    expires_at: string;
  }>(
    `SELECT id, goal_id, account_id, kind, amount_minor::text, expires_at::text
       FROM goal_pledges WHERE household_id = $1 AND status = 'open' AND expires_at >= now()
      ORDER BY created_at DESC`,
    [householdId],
  );

  // goals still counting on an account: the unallocated ones share what the earmarks leave, and all of them share its inflow
  const onAccount = (accountId: string, unallocatedOnly: boolean) =>
    links.rows.filter(
      (l) =>
        l.account_id === accountId &&
        !RELEASED.has(l.goal_state) &&
        (!unallocatedOnly || l.allocated_minor === null),
    );

  const median = goals.rows.some((g) => g.target_mode === "months_of_expenses")
    ? await medianMonthlyExpense(db, householdId, today, cfg.budgetHistoryMonths)
    : 0n;

  return goals.rows.map((g): GoalView => {
    const mine = links.rows.filter((l) => l.goal_id === g.id);
    const released = RELEASED.has(g.state);
    const consumed = BigInt(g.consumed_minor);

    let target = BigInt(g.target_minor);
    if (g.target_mode === "months_of_expenses" && g.target_months && median > 0n) {
      target = median * BigInt(g.target_months);
    }

    const accounts = mine.map((l) => {
      const contributions = g.progress_basis === "contributions" && l.kind === "investment";
      let base = BigInt(l.balance_minor);
      if (contributions) {
        base -= gains.get(l.account_id) ?? 0n;
        if (base < 0n) base = 0n;
      }
      const allocated = l.allocated_minor === null ? null : BigInt(l.allocated_minor);
      const othersFixed = pooled.rows
        .filter((p) => p.account_id === l.account_id && p.goal_id !== g.id)
        .reduce((s, p) => s + BigInt(p.allocated_minor), 0n);
      const backing =
        released || l.currency !== g.currency
          ? 0n
          : backingShare({
              baseMinor: base,
              mineMinor: allocated,
              othersFixedMinor: othersFixed,
              unallocatedPeers: onAccount(l.account_id, true).filter((o) => o.goal_id !== g.id).length,
            });
      return {
        accountId: l.account_id,
        name: l.name,
        allocatedMinor: l.allocated_minor,
        backingMinor: backing.toString(),
        _backing: backing,
        _net:
          (netByAccount.get(l.account_id) ?? 0n) / BigInt(Math.max(1, onAccount(l.account_id, false).length)),
      };
    });

    const backing =
      g.completed_minor !== null ? BigInt(g.completed_minor) : accounts.reduce((s, a) => s + a._backing, 0n);
    const progress = goalProgress(target, backing, consumed);
    const completed = g.state === "completed";
    const pct = completed ? 100 : progress.percent;
    const net = accounts.reduce((s, a) => s + a._net, 0n);
    const pace$ = paceMinor(net);
    const required =
      g.kind === "one_off" ? requiredMonthlyMinor(progress.remainingMinor, g.target_date, today) : null;

    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      state: g.state,
      currency: g.currency,
      targetMinor: target.toString(),
      targetDate: g.target_date,
      targetMode: g.target_mode,
      targetMonths: g.target_months,
      progressBasis: g.progress_basis,
      consumedMinor: g.consumed_minor,
      completedMinor: g.completed_minor,
      color: g.color,
      icon: g.icon,
      notes: g.notes,
      accounts: accounts.map(({ _backing, _net, ...a }) => a),
      backingMinor: backing.toString(),
      progressMinor: progress.progressMinor.toString(),
      remainingMinor: progress.remainingMinor.toString(),
      percent: pct,
      requiredMonthlyMinor: required === null ? null : required.toString(),
      paceMinor: pace$.toString(),
      status: goalStatus({
        kind: g.kind,
        remainingMinor: progress.remainingMinor,
        requiredMonthlyMinor: required,
        paceMinor: pace$,
        completed,
      }),
      openPledges: pledges.rows
        .filter((p) => p.goal_id === g.id)
        .map((p) => ({
          id: p.id,
          accountId: p.account_id,
          kind: p.kind,
          amountMinor: p.amount_minor,
          expiresAt: p.expires_at,
        })),
    };
  });
}

/**
 * Settle open pledges against what actually happened: an inflow on the pledged account within the
 * window, close enough in amount. Expires pledges whose window has passed. Safe to run repeatedly.
 */
export async function settlePledges(
  db: Db,
  householdId: string,
): Promise<{ matched: number; expired: number }> {
  const expired = await db.query(
    "UPDATE goal_pledges SET status = 'expired' WHERE household_id = $1 AND status = 'open' AND expires_at < now()",
    [householdId],
  );
  const open = await db.query<{
    id: string;
    account_id: string;
    kind: string;
    amount_minor: string;
    currency: string;
    created_on: string;
    expires_on: string;
    account_kind: string;
  }>(
    `SELECT p.id, p.account_id, p.kind, p.amount_minor::text, trim(p.currency) AS currency,
            to_char(p.created_at,'YYYY-MM-DD') AS created_on, to_char(p.expires_at,'YYYY-MM-DD') AS expires_on,
            a.kind AS account_kind
       FROM goal_pledges p JOIN accounts a ON a.id = p.account_id
      WHERE p.household_id = $1 AND p.status = 'open'`,
    [householdId],
  );
  let matched = 0;
  for (const p of open.rows) {
    const tol = PLEDGE_DATE_TOLERANCE_DAYS;
    const cands = await db.query<{ id: string; amount_minor: string }>(
      `SELECT t.id, t.amount_minor::text FROM transactions t
        WHERE t.household_id = $1 AND t.account_id = $2 AND t.amount_minor > 0 AND NOT t.is_split
          AND t.posted_on >= $3::date - $5::int
          AND t.posted_on <= GREATEST($3::date + $5::int, $4::date)
          AND NOT EXISTS (SELECT 1 FROM goal_pledges x WHERE x.matched_transaction_id = t.id)
          -- a reconciliation bump on an investment account is market movement, not a deposit
          AND NOT (t.kind = 'reconciliation' AND $6 = 'investment')
        ORDER BY abs(t.amount_minor - $7::bigint), t.posted_on`,
      [householdId, p.account_id, p.created_on, p.expires_on, tol, p.account_kind, p.amount_minor],
    );
    const want = BigInt(p.amount_minor);
    const hit = cands.rows.find((c) =>
      pledgeAmountMatches(want, BigInt(c.amount_minor), exponentOf(p.currency)),
    );
    if (!hit) continue;
    try {
      const res = await db.query(
        `UPDATE goal_pledges SET status = 'matched', matched_transaction_id = $2
          WHERE id = $1 AND status = 'open'`,
        [p.id, hit.id],
      );
      matched += res.rowCount ?? 0;
    } catch (err) {
      // another pledge claimed the same transaction first: leave this one open
      if ((err as { code?: string }).code !== "23505") throw err;
    }
  }
  return { matched, expired: expired.rowCount ?? 0 };
}
