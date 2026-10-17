/**
 * Insights: plain-language things worth noticing, each with the evidence it rests on and a question to ask the
 * assistant about it. Computed from the viewer's own visible data on request; nothing is stored, so an insight
 * can never outlive the facts behind it.
 *
 * Every threshold comes from the household's settings, and every comparison is like for like: this month so
 * far is set against the same days of earlier months, and an average divides by the months that actually have
 * data, so a household with six weeks of history is not told it is "above usual" against months it never had.
 */
import {
  cleanPayee,
  type HouseholdSettings,
  localeFor,
  monthlyEquivalentMinor,
  todayIn,
} from "@financer/core";
import type pg from "pg";
import { computeBudgetMonth } from "./budget-service.js";
import { SERIES_COLUMNS, type SeriesRow, scheduleOf } from "./recurring-service.js";

export type Tone = "good" | "watch" | "info";
export interface Insight {
  id: string;
  tone: Tone;
  title: string;
  detail: string;
  evidence: string;
  link: string;
  ask: string;
}

const money = (minor: bigint | string, currency: string, locale: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(BigInt(minor)) / 100);

/** Who is asking: their visible accounts decide what is counted, the household's settings decide the thresholds. */
export interface InsightViewer {
  householdId: string;
  userId: string;
  currency: string;
  settings: HouseholdSettings;
}

export async function computeInsights(
  pool: Pick<pg.Pool, "query">,
  a: InsightViewer,
): Promise<{ asOf: string; currency: string; insights: Insight[] }> {
  const cfg = a.settings;
  const today = todayIn(cfg.timezone);
  const h = a.householdId;
  const u = a.userId;
  const cur = a.currency;
  const locale = localeFor(cur, cfg.locale);
  const c2 = (m: bigint | string, c: string = cur) => money(m, c, locale);
  const hist = cfg.insightHistoryMonths;

  // every read this needs starts now, together; the rules below only wait for what they use
  const [
    byCat,
    month,
    outflows,
    priceChanges,
    cash,
    uncat,
    recentTx,
    history,
    budgetMonth,
    overdue,
    looksPaid,
    subs,
    goal,
  ] = await Promise.all([
    // each category this month so far, against its usual over the same days of the earlier months
    pool.query<{
      name: string | null;
      id: string | null;
      cur: string;
      avg: string;
      obs: string;
      cat_months: string;
    }>(
      `WITH m AS NOT MATERIALIZED (SELECT date_trunc('month', $2::date)::date AS s, extract(day FROM $2::date)::int AS d),
            obs AS (SELECT GREATEST(count(DISTINCT date_trunc('month', l.posted_on)), 1) AS n
                      FROM analytics_lines l, m
                     WHERE l.household_id = $1 AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))
                       AND l.posted_on < m.s AND l.posted_on >= m.s - make_interval(months => $4::int))
       SELECT c.name, c.id,
              COALESCE(-sum(l.amount_minor) FILTER (WHERE l.posted_on >= m.s), 0)::text AS cur,
              (COALESCE(-sum(l.amount_minor) FILTER (WHERE l.posted_on < m.s
                 AND extract(day FROM l.posted_on) <= m.d), 0) / (SELECT n FROM obs))::bigint::text AS avg,
              (SELECT n FROM obs)::text AS obs,
              count(DISTINCT date_trunc('month', l.posted_on)) FILTER (WHERE l.posted_on < m.s)::text AS cat_months
         FROM analytics_lines l CROSS JOIN m LEFT JOIN categories c ON c.id = l.category_id
        WHERE l.household_id = $1 AND l.amount_minor < 0
          AND l.posted_on >= m.s - make_interval(months => $4::int) AND l.posted_on <= $2::date
          AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))
        GROUP BY c.name, c.id`,
      [h, today, u, hist],
    ),
    // this month so far, the same days of earlier months, and whole earlier months, per month that has data
    pool.query<{
      spent: string;
      income: string;
      inv: string;
      pspent: string;
      pincome: string;
      pinv: string;
      full_spent: string;
      obs: string;
      has_history: boolean;
    }>(
      `WITH m AS NOT MATERIALIZED (SELECT date_trunc('month', $2::date)::date AS s, extract(day FROM $2::date)::int AS d),
            obs AS (SELECT count(DISTINCT date_trunc('month', l.posted_on)) AS n
                      FROM analytics_lines l, m
                     WHERE l.household_id = $1 AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))
                       AND l.posted_on < m.s AND l.posted_on >= m.s - make_interval(months => $4::int)),
            div AS (SELECT GREATEST(n, 1) AS n FROM obs)
       SELECT COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.s), 0)::text AS spent,
              COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on >= m.s), 0)::text AS income,
              COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.s
                 AND t.kind = 'investment_contribution'), 0)::text AS inv,
              (COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on < m.s
                 AND extract(day FROM l.posted_on) <= m.d), 0) / (SELECT n FROM div))::bigint::text AS pspent,
              (COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on < m.s
                 AND extract(day FROM l.posted_on) <= m.d), 0) / (SELECT n FROM div))::bigint::text AS pincome,
              (COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on < m.s
                 AND extract(day FROM l.posted_on) <= m.d AND t.kind = 'investment_contribution'), 0)
                 / (SELECT n FROM div))::bigint::text AS pinv,
              (COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on < m.s), 0)
                 / (SELECT n FROM div))::bigint::text AS full_spent,
              (SELECT n FROM obs)::text AS obs,
              ((SELECT n FROM obs) > 0) AS has_history
         FROM analytics_lines l JOIN transactions t ON t.id = l.transaction_id CROSS JOIN m
        WHERE l.household_id = $1 AND l.posted_on >= m.s - make_interval(months => $4::int)
          AND l.posted_on <= $2::date AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))`,
      [h, today, u, hist],
    ),
    // this month's outgoing payments, one row each, for the biggest payment and first-time payees
    pool.query<{ payee: string; amount: string; posted_on: string }>(
      `SELECT t.payee, (-t.amount_minor)::text AS amount, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on
         FROM transactions t
        WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))) AND t.in_analytics AND NOT t.is_split
          AND NOT t.is_transfer AND t.amount_minor < 0 AND t.posted_on >= date_trunc('month', $3::date)
        ORDER BY t.amount_minor ASC LIMIT 500`,
      [h, u, today],
    ),
    pool.query<{ name: string; previous: string; now: string; on: string; currency: string }>(
      `SELECT s.name, c.previous_minor::text AS previous, c.new_minor::text AS now,
              to_char(c.effective_on,'YYYY-MM-DD') AS on, trim(s.currency) AS currency
         FROM recurring_price_changes c JOIN recurring_series s ON s.id = c.series_id
        WHERE c.household_id = $1 AND c.effective_on >= $3::date - 60 AND ($2::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($2::uuid)))
        ORDER BY c.effective_on DESC LIMIT 3`,
      [h, u, today],
    ),
    pool.query<{ liquid: string }>(
      `SELECT COALESCE(sum(b.balance_minor), 0)::text AS liquid
         FROM accounts a JOIN account_balances b ON b.account_id = a.id
        WHERE a.household_id = $1 AND a.kind IN ('bank','cash') AND NOT a.archived AND NOT a.exclude_from_reports
          AND ($2::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($2::uuid))) AND trim(a.currency) = $3`,
      [h, u, cur],
    ),
    pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM transactions
        WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer AND NOT excluded AND NOT is_split
          AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))`,
      [h, u],
    ),
    // the last few weeks, for duplicate charges
    pool.query<{ payee: string; amount: string; account_id: string; posted_on: string }>(
      `SELECT t.payee, (-t.amount_minor)::text AS amount, t.account_id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on
         FROM transactions t
        WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))) AND t.in_analytics AND NOT t.is_split
          AND t.amount_minor < 0 AND t.payee <> '' AND t.posted_on >= $3::date - 30
        ORDER BY t.posted_on`,
      [h, u, today],
    ),
    // payees paid before this month, so first-time payees can be told from regulars
    pool.query<{ payee: string }>(
      `SELECT DISTINCT t.payee FROM transactions t
        WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))) AND t.amount_minor < 0 AND t.payee <> ''
          AND t.posted_on < date_trunc('month', $3::date)
          AND t.posted_on >= date_trunc('month', $3::date) - make_interval(months => $4::int)
        LIMIT 20000`,
      [h, u, today, hist],
    ),
    computeBudgetMonth(pool, a, today.slice(0, 7)),
    pool.query<{ n: string; amt: string }>(
      `SELECT count(*)::text AS n, COALESCE(sum(COALESCE(o.expected_minor, s.amount_minor)), 0)::text AS amt
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.household_id = $1 AND o.status = 'scheduled' AND s.status = 'active'
          AND s.kind IN ('bill','subscription','installment') AND trim(s.currency) = $4
          AND o.due_on < $2::date AND o.due_on >= $2::date - 60 AND ($3::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($3::uuid)))
          AND NOT EXISTS (SELECT 1 FROM recurring_allocations x
                           WHERE x.occurrence_id = o.id AND x.state IN ('confirmed','suggested'))`,
      [h, today, u, cur],
    ),
    pool.query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM recurring_occurrences o JOIN recurring_series s ON s.id = o.series_id
        WHERE o.household_id = $1 AND o.status = 'scheduled' AND s.status = 'active' AND ($2::uuid IS NULL OR s.account_id IS NULL OR s.account_id IN (SELECT visible_accounts($2::uuid)))
          AND EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id AND x.state = 'suggested')`,
      [h, u],
    ),
    pool.query<SeriesRow>(
      `SELECT ${SERIES_COLUMNS} FROM recurring_series
        WHERE household_id = $1 AND status = 'active' AND kind = 'subscription' AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))
          AND trim(currency) = $3`,
      [h, u, cur],
    ),
    pool.query<{ name: string; target_date: string; days: number }>(
      `SELECT g.name, to_char(g.target_date,'YYYY-MM-DD') AS target_date, (g.target_date - $2::date) AS days
         FROM goals g
        WHERE g.household_id = $1 AND g.state = 'active' AND g.target_date IS NOT NULL AND g.target_date >= $2::date
          AND NOT EXISTS (SELECT 1 FROM goal_accounts ga WHERE ga.goal_id = g.id AND NOT ($3::uuid IS NULL OR ga.account_id IS NULL OR ga.account_id IN (SELECT visible_accounts($3::uuid))))
        ORDER BY g.target_date LIMIT 1`,
      [h, today, u],
    ),
  ]);

  const out: Insight[] = [];
  const mrow = month.rows[0];
  const spent = BigInt(mrow?.spent ?? "0");
  const income = BigInt(mrow?.income ?? "0");
  const avgSpent = BigInt(mrow?.pspent ?? "0");
  const avgIncome = BigInt(mrow?.pincome ?? "0");
  const fullMonthSpend = BigInt(mrow?.full_spent ?? "0");
  // money put into investments is saved, not spent, when measuring what the household keeps
  const invested = BigInt(mrow?.inv ?? "0");
  const avgInvested = BigInt(mrow?.pinv ?? "0");
  const monthsOfHistory = Number(mrow?.obs ?? 0);
  const hasHistory = mrow?.has_history === true;
  const dayOfMonth = Number(today.slice(8, 10));
  const basis = `the same days of the ${monthsOfHistory} earlier month${monthsOfHistory === 1 ? "" : "s"} with data`;

  // 1. a category running well above its usual
  const minExtra = (spent * BigInt(cfg.insightRiseMinSharePct)) / 100n;
  const rising = hasHistory
    ? byCat.rows
        .filter((r) => r.name)
        .map((r) => ({
          name: r.name as string,
          cur: BigInt(r.cur),
          avg: BigInt(r.avg),
          seenInMonths: Number(r.cat_months),
        }))
        // an irregular cost (a quarterly fee, an annual premium) has no "usual" month to rise above
        .filter((r) => r.seenInMonths >= Math.min(cfg.insightRiseMinMonths, monthsOfHistory))
        .filter(
          (r) =>
            r.avg > 0n && r.cur * 100n >= r.avg * BigInt(cfg.insightRisePct) && r.cur - r.avg >= minExtra,
        )
        .sort((x, y) => Number(y.cur - y.avg - (x.cur - x.avg)))
        .slice(0, 2)
    : [];
  for (const r of rising) {
    const pct = Number(((r.cur - r.avg) * 100n) / r.avg);
    out.push({
      id: `rise-${r.name}`,
      tone: "watch",
      title: `${r.name} is ${pct}% above your usual`,
      detail: `${c2(r.cur)} so far this month, against about ${c2(r.avg)} by this day in ${basis}.`,
      evidence: `Spending in this category this month, against ${basis}.`,
      link: "/transactions",
      ask: `Why is my ${r.name} spending higher than usual this month?`,
    });
  }

  // 2. the biggest single expense
  const big = outflows.rows[0];
  if (big && spent > 0n && BigInt(big.amount) * 100n >= spent * BigInt(cfg.insightBigPaymentSharePct))
    out.push({
      id: "biggest",
      tone: "info",
      title: `Your biggest expense this month was ${c2(big.amount)}`,
      detail: `${cleanPayee(big.payee) || "A payment"} on ${big.posted_on}, which is ${Number((BigInt(big.amount) * 100n) / spent)}% of this month's spending.`,
      evidence: "The largest single outgoing transaction since the start of the month.",
      link: "/transactions",
      ask: "What was my biggest expense this month?",
    });

  // 3. somewhere new: compared by the cleaned payee name, so a changing reference number is not "new"
  const known = new Set(history.rows.map((r) => cleanPayee(r.payee).toLowerCase()));
  const newByPayee = new Map<string, { name: string; total: bigint }>();
  for (const r of outflows.rows) {
    const name = cleanPayee(r.payee);
    const key = name.toLowerCase();
    if (!name || known.has(key)) continue;
    const e = newByPayee.get(key) ?? { name, total: 0n };
    e.total += BigInt(r.amount);
    newByPayee.set(key, e);
  }
  if (hasHistory)
    for (const p of [...newByPayee.values()].sort((x, y) => Number(y.total - x.total)).slice(0, 2))
      if (spent > 0n && p.total * 100n >= spent * BigInt(cfg.insightNewPayeeSharePct))
        out.push({
          id: `new-${p.name}`,
          tone: "info",
          title: `New this month: ${p.name}`,
          detail: `You have paid ${c2(p.total)} here, and had not in the ${hist} months before this one.`,
          evidence: `A payee with no payments in the ${hist} months before this one.`,
          link: `/transactions?q=${encodeURIComponent(p.name)}`,
          ask: `What have I paid to ${p.name}?`,
        });

  // 4. looks charged twice: same cleaned payee, same amount, same account, close together
  const groups = new Map<string, { name: string; amount: string; dates: string[] }>();
  for (const r of recentTx.rows) {
    const name = cleanPayee(r.payee);
    const key = `${name.toLowerCase()}|${r.amount}|${r.account_id}`;
    const g = groups.get(key) ?? { name, amount: r.amount, dates: [] };
    g.dates.push(r.posted_on);
    groups.set(key, g);
  }
  const dayNum = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
  const dups = [...groups.values()]
    .filter((g) => g.dates.length >= 2)
    .map((g) => {
      const days = g.dates.map(dayNum).sort((x, y) => x - y);
      // the tightest run of two or more payments inside the window
      let best: number[] = [];
      for (const start of days) {
        const run = days.filter((d) => d >= start && d - start <= cfg.duplicateChargeDays);
        if (run.length > best.length) best = run;
      }
      return {
        ...g,
        n: best.length,
        first: g.dates.find((d) => dayNum(d) === best[0]) ?? g.dates[0] ?? "",
      };
    })
    .filter((g) => g.n >= 2)
    .sort((x, y) => Number(BigInt(y.amount) - BigInt(x.amount)))
    .slice(0, 3);
  for (const d of dups)
    out.push({
      id: `dup-${d.name}-${d.amount}`,
      tone: "watch",
      title: `${d.name} may have been charged twice`,
      detail: `${d.n} payments of ${c2(d.amount)} within ${cfg.duplicateChargeDays} days, starting ${d.first}.`,
      evidence: `Same payee, same amount and same account, within a ${cfg.duplicateChargeDays} day window.`,
      link: `/transactions?q=${encodeURIComponent(d.name)}`,
      ask: `Did ${d.name} charge me twice?`,
    });

  // 5. a subscription got dearer
  for (const p of priceChanges.rows)
    out.push({
      id: `price-${p.name}-${p.on}`,
      tone: "watch",
      title: `${p.name} went from ${c2(p.previous, p.currency)} to ${c2(p.now, p.currency)}`,
      detail: `Noticed from ${p.on}. Worth deciding whether it is still worth it.`,
      evidence: "A change in the amount of a recurring payment, found when it was matched.",
      link: "/bills",
      ask: "Which of my subscriptions got more expensive?",
    });

  // 6. how this month's saving compares, like for like (same days of earlier months), and not in the first days
  if (hasHistory && income > 0n && avgIncome > 0n && dayOfMonth >= cfg.insightMinDayOfMonth) {
    const now = Number(((income - (spent - invested)) * 100n) / income);
    const before = Number(((avgIncome - (avgSpent - avgInvested)) * 100n) / avgIncome);
    if (Math.abs(now - before) >= cfg.insightSavingRateDeltaPts)
      out.push({
        id: "saving-rate",
        tone: now > before ? "good" : "watch",
        title: `You are keeping ${now}% of income, ${now > before ? "up" : "down"} from about ${before}%`,
        detail: `This month so far, against ${basis}.`,
        evidence: `Income less spending (money put into investments counts as kept), this month so far against ${basis}.`,
        link: "/plan",
        ask: "How is my saving rate changing?",
      });
  }

  // 7. idle cash, against whole months of spending
  const liquid = BigInt(cash.rows[0]?.liquid ?? "0");
  if (hasHistory && fullMonthSpend > 0n && liquid > fullMonthSpend * BigInt(cfg.insightIdleCashMonths))
    out.push({
      id: "idle-cash",
      tone: "info",
      title: `You hold more than ${cfg.insightIdleCashMonths} months of spending in cash`,
      detail: `${c2(liquid)} sits in bank and cash accounts. Keep what you would need in an emergency; the rest could be put to work.`,
      evidence: `Bank and cash balances against your average monthly spending over ${monthsOfHistory} month${monthsOfHistory === 1 ? "" : "s"}.`,
      link: "/plan",
      ask: "Do I hold too much in cash?",
    });

  const un = Number(uncat.rows[0]?.n ?? 0);
  if (un > 0)
    out.push({
      id: "uncategorised",
      tone: "info",
      title: `${un} transaction${un === 1 ? "" : "s"} still need a category`,
      detail: "Sorting them sharpens every report and budget. Suggestions are offered as you open each one.",
      evidence: "Transactions with no category that are not transfers.",
      link: "/transactions?category=none",
      ask: "Which transactions need a category?",
    });

  // 8. budgets: over budget this month, judged the same way the budgets screen judges them
  const overLines = budgetMonth.lines.filter((l) => l.status === "over");
  if (overLines.length > 0) {
    const names = await pool.query<{ id: string; name: string }>(
      "SELECT id, name FROM categories WHERE household_id = $1 AND id = ANY($2::uuid[])",
      [h, overLines.map((l) => l.categoryId)],
    );
    const nameOf = new Map(names.rows.map((r) => [r.id, r.name]));
    const listed = overLines.map((l) => nameOf.get(l.categoryId) ?? "A category");
    out.push({
      id: "budget-over",
      tone: "watch",
      title:
        overLines.length === 1
          ? `${listed[0]} is over its budget`
          : `${overLines.length} categories are over budget`,
      detail: listed.slice(0, 3).join(", "),
      evidence:
        "This month's spending against the budget set for each category, including what sits under it.",
      link: "/plan?tab=budget",
      ask: "Which budgets am I over this month?",
    });
  }

  // 9. bills past their due date
  const overdueCount = Number(overdue.rows[0]?.n ?? 0);

  // 9b. payments that look like a bill but wait for a yes
  const toConfirm = Number(looksPaid.rows[0]?.n ?? 0);
  if (toConfirm > 0)
    out.push({
      id: "confirm-payments",
      tone: "info",
      title:
        toConfirm === 1
          ? "1 payment looks like a bill you owe: confirm it"
          : `${toConfirm} payments look like bills you owe: confirm them`,
      detail: "A matching payment was found, but not close enough to be sure. One tap closes each bill.",
      evidence: "Payments within the bill's dates whose amount or name is close but not exact.",
      link: "/bills",
      ask: "Which bills look paid but are not confirmed?",
    });
  if (overdueCount > 0)
    out.push({
      id: "overdue",
      tone: "watch",
      title: `${overdueCount} ${overdueCount === 1 ? "bill is" : "bills are"} overdue`,
      detail: `${c2(overdue.rows[0]?.amt ?? "0")} is waiting. Pay them, or mark them paid or skipped so they stop showing up.`,
      evidence: "Scheduled payments past their due date.",
      link: "/bills",
      ask: "Which bills are overdue?",
    });

  // 10. what the subscriptions add up to each month
  if (subs.rows.length > 0) {
    const monthly = subs.rows.reduce(
      (t, x) => t + monthlyEquivalentMinor(BigInt(x.amount_minor), scheduleOf(x)),
      0n,
    );
    out.push({
      id: "subscriptions",
      tone: "info",
      title: `${subs.rows.length} subscription${subs.rows.length === 1 ? "" : "s"} cost about ${c2(monthly)} a month`,
      detail: "Worth a look for anything you no longer use.",
      evidence: "Your active subscriptions, each converted to a monthly amount.",
      link: "/bills",
      ask: "What am I paying for in subscriptions?",
    });
  }

  // 11. a goal whose date is close
  const g0 = goal.rows[0];
  if (g0 && g0.days <= 60)
    out.push({
      id: "goal-date",
      tone: "info",
      title: `${g0.name} is due in ${g0.days} day${g0.days === 1 ? "" : "s"}`,
      detail: "Check that the money set aside is on track.",
      evidence: `Goal target date ${g0.target_date}.`,
      link: "/plan?tab=goals",
      ask: `Am I on track for ${g0.name}?`,
    });

  // 12. spending ahead of income, once there is enough of the month to say so
  if (income > 0n && spent - invested > income && dayOfMonth >= cfg.insightMinDayOfMonth)
    out.push({
      id: "overspending",
      tone: "watch",
      title: "You have spent more than came in this month",
      detail: "This can be normal after a large payment. Check where it went.",
      evidence:
        "Money in and out this month, excluding transfers and excluded entries. Money put into investments is not counted as spent.",
      link: "/transactions",
      ask: "Why have I spent more than I earned this month?",
    });

  // the ones that need action first
  const order: Record<Tone, number> = { watch: 0, good: 1, info: 2 };
  out.sort((x, y) => order[x.tone] - order[y.tone]);

  return { asOf: today, currency: cur, insights: out };
}
