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
  amortize,
  cleanPayee,
  completedMonths,
  type HouseholdSettings,
  localeFor,
  monthlyEquivalentMinor,
  pickRate,
  RATE_SCALE_DIGITS,
  savingRatePct,
  todayIn,
  usualOf,
} from "@financer/core";
import type pg from "pg";
import { computeBudgetMonth } from "./budget-service.js";
import { dueItems, looksPaidCount, overdueSummary } from "./due-service.js";
import { FLOW_ROLLUP_FROM, refreshAnalyticsRollup, rollupFlow } from "./flow-sql.js";
import { loadRates } from "./fx-service.js";
import { SERIES_COLUMNS, type SeriesRow, scheduleOf } from "./recurring-service.js";

export type Tone = "good" | "watch" | "info";

/**
 * Six kinds, not fourteen. Each says what it measures, the least data it needs before it speaks, and how it talks.
 * A person sees at most one card per kind on the home screen.
 */
export type InsightKind = "spending" | "saving" | "regular" | "duplicates" | "budget" | "tidy";
export const INSIGHT_KINDS: Record<InsightKind, { label: string; formula: string; minData: string }> = {
  spending: {
    label: "Where spending changed",
    formula:
      "A category this month so far against the middle of the same days of the completed months; the biggest single payment; a payee never paid before.",
    minData:
      "At least three completed months (a half-month start never counts); a category must have been seen in two of them.",
  },
  saving: {
    label: "What you keep",
    formula:
      "Kept = income less spending, with money put into investments counted as kept, as a share of income; spending ahead of income; cash held against whole months of spending.",
    minData:
      "Three completed months, and at least half of a usual month's income already in, so a late salary is never a shortfall.",
  },
  regular: {
    label: "Regular payments",
    formula:
      "A bill or subscription that got dearer; what the subscriptions come to a month; bills past their date; payments that look like a bill and wait for a yes.",
    minData: "A bill or subscription set up or detected; a price change needs two matched payments.",
  },
  duplicates: {
    label: "Possible double charges",
    formula:
      "The same payee, amount and account twice within a few days, for amounts above the household's minimum.",
    minData: "Two matching payments in the last 30 days.",
  },
  budget: {
    label: "Budgets",
    formula: "A budget line whose spending, including what sits under it, has passed what is available.",
    minData: "At least one budget line set for this month.",
  },
  tidy: {
    label: "Tidy-up",
    formula: "Transactions with no category; a goal whose date is near.",
    minData: "At least one uncategorised transaction or a dated goal within sixty days.",
  },
};
const KIND_OF: [RegExp, InsightKind][] = [
  [/^(rise-|biggest$|new-|outlier-)/, "spending"],
  [/^(saving-rate$|income-pending$|overspending$|idle-cash$|invested-split$)/, "saving"],
  [/^(price-|subscriptions$|confirm-payments$|overdue$|loan-interest$|fx-mismatch)/, "regular"],
  [/^dup-/, "duplicates"],
  [/^budget-over$/, "budget"],
  [/^(uncategorised$|goal-date$)/, "tidy"],
];
export const kindOf = (id: string): InsightKind => KIND_OF.find(([re]) => re.test(id))?.[1] ?? "tidy";

export interface Insight {
  id: string;
  kind: InsightKind;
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
  const fullFlow = rollupFlow();
  const sameDaysFlow = rollupFlow("extract(day FROM l.posted_on) <= d.d");

  await refreshAnalyticsRollup(pool, h);

  // every read this needs starts now, together; the rules below only wait for what they use
  const [
    catMonths,
    monthly,
    firstData,
    outflows,
    priceChanges,
    cash,
    uncat,
    recentTx,
    history,
    budgetMonth,
    due,
    subs,
    goal,
  ] = await Promise.all([
    // each category, month by month: the whole month and the days up to today's day-of-month, so this month so far
    // can be set against the same days of the completed months
    pool.query<{ name: string | null; id: string | null; month: string; full: string; sd: string }>(
      `WITH d AS (SELECT extract(day FROM $2::date)::int AS d)
       SELECT c.name, c.id, to_char(l.posted_on,'YYYY-MM') AS month,
              ${fullFlow.spent}::text AS full, ${sameDaysFlow.spent}::text AS sd
         FROM ${FLOW_ROLLUP_FROM}, d
        WHERE l.household_id = $1 AND (l.amount_minor < 0 OR c.kind = 'expense')
          AND l.posted_on >= date_trunc('month', $2::date) - make_interval(months => $4::int) AND l.posted_on <= $2::date
          AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))
        GROUP BY c.name, c.id, to_char(l.posted_on,'YYYY-MM')`,
      [h, today, u, hist],
    ),
    // income, spending and investing, month by month, in full and up to today's day-of-month
    pool.query<{
      month: string;
      income: string;
      spent: string;
      invested: string;
      sd_income: string;
      sd_spent: string;
      sd_invested: string;
    }>(
      `WITH d AS (SELECT extract(day FROM $2::date)::int AS d)
       SELECT to_char(l.posted_on,'YYYY-MM') AS month,
              ${fullFlow.income}::text AS income, ${fullFlow.spent}::text AS spent, ${fullFlow.invested}::text AS invested,
              ${sameDaysFlow.income}::text AS sd_income, ${sameDaysFlow.spent}::text AS sd_spent,
              ${sameDaysFlow.invested}::text AS sd_invested
         FROM ${FLOW_ROLLUP_FROM}, d
        WHERE l.household_id = $1
          AND l.posted_on >= date_trunc('month', $2::date) - make_interval(months => $4::int) AND l.posted_on <= $2::date
          AND ($3::uuid IS NULL OR l.account_id IS NULL OR l.account_id IN (SELECT visible_accounts($3::uuid)))
        GROUP BY to_char(l.posted_on,'YYYY-MM')`,
      [h, today, u, hist],
    ),
    // where the household's data starts, so a half-month at the start is never taken for a usual month
    pool.query<{ first_on: string | null }>(
      // read from the transactions table (its date index answers this at once); going through the analytics view
      // would price every line of the whole history just to find the oldest date
      `SELECT to_char(min(t.posted_on),'YYYY-MM-DD') AS first_on FROM transactions t
        WHERE t.household_id = $1 AND t.in_analytics AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid)))`,
      [h, u],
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
    // the one definition of overdue and looks-paid (due-service.ts), the same the bell and the home screen use
    dueItems(pool, { householdId: h, userId: u }, today, 30),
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

  const out: Omit<Insight, "kind">[] = [];
  // ONE baseline for every comparison: the completed months (never this one, never a half-month start), and a
  // "usual" is only claimed with at least insightMinHistoryMonths of them
  const curMonth = today.slice(0, 7);
  const byMonth = new Map(monthly.rows.map((r) => [r.month, r]));
  const completed = completedMonths(today, hist, firstData.rows[0]?.first_on ?? null);
  const mrow = byMonth.get(curMonth);
  const spent = BigInt(mrow?.spent ?? "0");
  const income = BigInt(mrow?.income ?? "0");
  // money put into investments is saved, not spent, when measuring what the household keeps
  const invested = BigInt(mrow?.invested ?? "0");
  const monthsOfHistory = completed.length;
  const hasHistory = monthsOfHistory >= cfg.insightMinHistoryMonths;
  const usual = (pick: (r: (typeof monthly.rows)[number]) => string) =>
    usualOf(
      completed.map((m) =>
        BigInt(byMonth.get(m) ? pick(byMonth.get(m) as (typeof monthly.rows)[number]) : "0"),
      ),
      cfg.insightMinHistoryMonths,
    ) ?? 0n;
  const avgSpent = usual((r) => r.sd_spent);
  const avgIncome = usual((r) => r.sd_income);
  const avgInvested = usual((r) => r.sd_invested);
  const fullMonthSpend = usual((r) => r.spent);
  // What a whole completed month brings in. Anything said "against income" waits until most of it has arrived, so a
  // salary paid on the 25th is not a shortfall on the 8th. With no usual there is nothing to judge by.
  const fullIncome = usual((r) => r.income);
  const incomeSettled =
    hasHistory && fullIncome > 0n && income * 100n >= fullIncome * BigInt(cfg.insightMinIncomeSharePct);
  const dayOfMonth = Number(today.slice(8, 10));
  const basis = `the same days of the ${monthsOfHistory} completed month${monthsOfHistory === 1 ? "" : "s"} before this one`;

  // 1. a category running well above its usual
  const minExtra = (spent * BigInt(cfg.insightRiseMinSharePct)) / 100n;
  const catRows = new Map<
    string,
    { name: string; cur: bigint; sd: Map<string, bigint>; full: Map<string, bigint> }
  >();
  for (const r of catMonths.rows) {
    if (!r.name) continue;
    const e = catRows.get(r.name) ?? { name: r.name, cur: 0n, sd: new Map(), full: new Map() };
    if (r.month === curMonth) e.cur += BigInt(r.full);
    else {
      e.sd.set(r.month, BigInt(r.sd));
      e.full.set(r.month, BigInt(r.full));
    }
    catRows.set(r.name, e);
  }
  const rising = hasHistory
    ? [...catRows.values()]
        .map((e) => ({
          name: e.name,
          cur: e.cur,
          avg:
            usualOf(
              completed.map((m) => e.sd.get(m) ?? 0n),
              cfg.insightMinHistoryMonths,
            ) ?? 0n,
          seenInMonths: completed.filter((m) => (e.full.get(m) ?? 0n) > 0n).length,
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

  // 2b. one payment far above the usual size of payments: it may be a one-off that skews every average, so ask
  const amounts = outflows.rows.map((r) => BigInt(r.amount)).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const usualPayment = amounts.length >= 8 ? (amounts[Math.floor(amounts.length / 2)] as bigint) : 0n;
  if (big && usualPayment > 0n && BigInt(big.amount) >= usualPayment * BigInt(cfg.insightOutlierMultiple)) {
    const who = cleanPayee(big.payee) || "a payment";
    out.push({
      id: `outlier-${who}`,
      tone: "info",
      title: `${c2(big.amount)} to ${who} is far above your usual payments`,
      detail:
        "If it is a one-off, mark it one-time so it does not skew your averages and budgets. If it is regular, leave it as it is.",
      evidence: `The largest payment this month is at least ${cfg.insightOutlierMultiple} times the middle payment of ${amounts.length} this month.`,
      link: `/transactions?q=${encodeURIComponent(who)}`,
      ask: `Should I mark the ${who} payment as a one-time purchase?`,
    });
  }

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
    // two teas or two recharges are not a double charge
    .filter((g) => BigInt(g.amount) >= BigInt(cfg.duplicateChargeMinAmount) * 100n)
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
  if (incomeSettled && income > 0n && avgIncome > 0n && dayOfMonth >= cfg.insightMinDayOfMonth) {
    const now = savingRatePct({ incomeMinor: income, spentMinor: spent, investedMinor: invested }) ?? 0;
    const before =
      savingRatePct({ incomeMinor: avgIncome, spentMinor: avgSpent, investedMinor: avgInvested }) ?? 0;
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
  const { count: overdueCount, amountMinor: overdueAmount } = overdueSummary(due, cur);

  // 9b. payments that look like a bill but wait for a yes
  const toConfirm = looksPaidCount(due);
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
      detail: `${c2(overdueAmount)} is waiting. Pay them, or mark them paid or skipped so they stop showing up.`,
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
  const aheadOfIncome = spent - invested > income && dayOfMonth >= cfg.insightMinDayOfMonth;
  if (hasHistory && fullIncome > 0n && !incomeSettled && aheadOfIncome)
    out.push({
      id: "income-pending",
      tone: "info",
      title: "Most of this month's income has not arrived yet",
      detail: `${c2(income)} in so far, against about ${c2(fullIncome)} in a usual month. Comparisons with income wait until more of it is in.`,
      evidence: `Money in this month so far, against the average whole month over ${monthsOfHistory} earlier month${monthsOfHistory === 1 ? "" : "s"}.`,
      link: "/transactions",
      ask: "When does my income usually arrive?",
    });
  if (incomeSettled && income > 0n && aheadOfIncome)
    out.push({
      id: "overspending",
      tone: "watch",
      title: "Spending is ahead of the money that has come in this month",
      detail:
        "This can be normal after a large payment or before a salary. It may be worth seeing where it went.",
      evidence:
        "Money in and out this month, excluding transfers and excluded entries. Money put into investments is not counted as spent.",
      link: "/transactions",
      ask: "Why have I spent more than I earned this month?",
    });

  // 13. where loan payments went: interest against what reduced the debt, from each loan's own schedule, over the last 12 months
  {
    const loans = await pool.query<{ details: Record<string, unknown>; opening_date: string; balance: string }>(
      `SELECT a.details, to_char(a.opening_date,'YYYY-MM-DD') AS opening_date, COALESCE(b.balance_minor, 0)::text AS balance
         FROM accounts a LEFT JOIN account_balances b ON b.account_id = a.id
        WHERE a.household_id = $1 AND a.kind = 'loan' AND NOT a.archived AND trim(a.currency) = $3
          AND a.id IN (SELECT visible_accounts($2::uuid))`,
      [h, u, cur],
    );
    const yearAgo = new Date(`${today}T00:00:00Z`);
    yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
    const from = yearAgo.toISOString().slice(0, 10);
    let interest = 0n;
    let principal = 0n;
    for (const l of loans.rows) {
      const d = l.details as {
        rateBp?: number;
        termMonths?: number;
        startDate?: string;
        originalPrincipalMinor?: string;
        rateChanges?: { from: string; rateBp: number }[];
        onRateChange?: "keep-term" | "keep-payment";
        prepayments?: { on: string; amountMinor: string }[];
      };
      const p0 = d.originalPrincipalMinor ? BigInt(d.originalPrincipalMinor) : -BigInt(l.balance);
      if (d.rateBp === undefined || !d.termMonths || p0 <= 0n) continue;
      const s = amortize({
        principalMinor: p0,
        rateBp: d.rateBp,
        termMonths: d.termMonths,
        startDate: d.startDate ?? l.opening_date,
        rateChanges: d.rateChanges,
        onRateChange: d.onRateChange,
        prepayments: (d.prepayments ?? []).map((p) => ({ on: p.on, amountMinor: BigInt(p.amountMinor) })),
      });
      for (const i of s.instalments)
        if (i.date > from && i.date <= today) {
          interest += i.interestMinor;
          principal += i.principalMinor;
        }
    }
    if (interest > 0n)
      out.push({
        id: "loan-interest",
        tone: "info",
        title: `About ${c2(interest)} of your loan payments in the last year was interest`,
        detail: `The other ${c2(principal)} brought down what you owe. A lump-sum prepayment cuts the interest in the years ahead.`,
        evidence:
          "Each loan's own schedule (its rate, term and any prepayments you recorded), the instalments of the last 12 months.",
        link: "/accounts",
        ask: "How much of my loan payments is interest?",
      });
  }

  // 14. money that went into investments this month (SIPs and the like) is kept, not spent: said once so the totals are not misread
  if (invested > 0n)
    out.push({
      id: "invested-split",
      tone: "good",
      title: `${c2(invested)} went into investments this month`,
      detail:
        "SIPs and other money put into investments are counted as kept, not as spending, so your spending total leaves them out.",
      evidence:
        "Money moved into investment accounts this month so far, taken out of what counts as spent and added to what you kept.",
      link: "/investments",
      ask: "How much did I invest this month?",
    });

  // 15. a transfer between two currencies whose own rate is far from the rate on file
  {
    const legs = await pool.query<{
      id: string;
      day: string;
      out_minor: string;
      out_cur: string;
      in_minor: string;
      in_cur: string;
    }>(
      `SELECT t.id, to_char(o.posted_on,'YYYY-MM-DD') AS day, (-o.amount_minor)::text AS out_minor, trim(ao.currency) AS out_cur,
              i.amount_minor::text AS in_minor, trim(ai.currency) AS in_cur
         FROM transfers t
         JOIN transactions o ON o.id = t.outflow_transaction_id JOIN accounts ao ON ao.id = o.account_id
         JOIN transactions i ON i.id = t.inflow_transaction_id  JOIN accounts ai ON ai.id = i.account_id
        WHERE t.household_id = $1 AND trim(ao.currency) <> trim(ai.currency) AND o.posted_on > $3::date - 90
          AND o.account_id IN (SELECT visible_accounts($2::uuid)) AND i.account_id IN (SELECT visible_accounts($2::uuid))
          AND o.amount_minor < 0 AND i.amount_minor > 0
        ORDER BY o.posted_on DESC LIMIT 20`,
      [h, u, today],
    );
    if (legs.rows.length > 0) {
      const rates = await loadRates(pool, h, today, 120);
      for (const l of legs.rows) {
        const hit = pickRate(rates, l.out_cur, l.in_cur, l.day, 120);
        if (!hit) continue;
        const own = Number(BigInt(l.in_minor)) / Number(BigInt(l.out_minor));
        // the rate on file is a whole number scaled by 10^RATE_SCALE_DIGITS
        const onFile = Number(hit.rate) / 10 ** RATE_SCALE_DIGITS;
        const diff = (Math.abs(own - onFile) / onFile) * 100;
        if (diff < cfg.insightFxMismatchPct) continue;
        out.push({
          id: `fx-mismatch-${l.id}`,
          tone: "watch",
          title: `A ${l.out_cur} to ${l.in_cur} transfer on ${l.day} is ${Math.round(diff)}% away from the rate on file`,
          detail: `${money(l.out_minor, l.out_cur, locale)} went out and ${money(l.in_minor, l.in_cur, locale)} came in. Check both amounts for a typing slip; if they are right, the exchange cost you the difference.`,
          evidence: `The rate the two amounts imply against the saved ${l.out_cur} to ${l.in_cur} rate nearest that day; it is pointed out above ${cfg.insightFxMismatchPct}%.`,
          link: "/transactions",
          ask: "Why does this currency transfer look off?",
        });
        break;
      }
    }
  }

  // the ones that need action first
  // good news first, then what is worth a look, then what is good to know; what a person already dismissed stays away
  const order: Record<Tone, number> = { good: 0, watch: 1, info: 2 };
  const dismissed = await pool.query<{ insight_key: string }>(
    `SELECT insight_key FROM insight_dismissals
      WHERE user_id = $1 AND (state = 'dismissed' OR until >= $2::date)`,
    [u, today],
  );
  const hidden = new Set(dismissed.rows.map((r) => r.insight_key));
  const shown = out.filter((i) => !hidden.has(i.id));
  shown.sort((x, y) => order[x.tone] - order[y.tone]);

  return { asOf: today, currency: cur, insights: shown.map((i) => ({ ...i, kind: kindOf(i.id) })) };
}
