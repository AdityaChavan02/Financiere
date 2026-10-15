/**
 * Insights: plain-language things worth noticing, each with the evidence it rests on and a question to ask the
 * assistant about it. Computed from the viewer's own visible data on request; nothing is stored, so an insight
 * can never outlive the facts behind it.
 */
import { cleanPayee, todayIn } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../app.js";

type Tone = "good" | "watch" | "info";
interface Insight {
  id: string;
  tone: Tone;
  title: string;
  detail: string;
  evidence: string;
  link: string;
  ask: string;
}

const c2 = (minor: bigint | string, currency: string) =>
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency }).format(
    Number(BigInt(minor)) / 100,
  );

export async function insightRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.get("/api/insights", async (request) => {
    const a = requireAuth(request);
    const today = todayIn();
    const h = a.householdId;
    const u = a.userId;
    const cur = a.currency;

    const [byCat, month, biggest, payees, dups, priceChanges, cash, uncat] = await Promise.all([
      // each category this month so far, against the average of the three months before it over the same days
      pool.query<{ name: string | null; id: string | null; cur: string; avg: string }>(
        `WITH m AS (SELECT date_trunc('month', $2::date)::date AS s)
         SELECT c.name, c.id,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.posted_on >= m.s), 0)::text AS cur,
                (COALESCE(-sum(l.amount_minor) FILTER (WHERE l.posted_on < m.s
                   AND l.posted_on >= m.s - interval '3 months'
                   AND extract(day FROM l.posted_on) <= extract(day FROM $2::date)), 0) / 3)::bigint::text AS avg
           FROM analytics_lines l CROSS JOIN m LEFT JOIN categories c ON c.id = l.category_id
          WHERE l.household_id = $1 AND l.amount_minor < 0 AND l.posted_on >= m.s - interval '3 months'
            AND l.posted_on <= $2::date AND acct_visible(l.account_id, $3)
          GROUP BY c.name, c.id`,
        [h, today, u],
      ),
      pool.query<{
        spent: string;
        income: string;
        pspent: string;
        pincome: string;
        inv: string;
        pinv: string;
      }>(
        `WITH m AS (SELECT date_trunc('month', $2::date)::date AS s)
         SELECT COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.s), 0)::text AS spent,
                COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on >= m.s), 0)::text AS income,
                (COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on < m.s), 0) / 3)::bigint::text AS pspent,
                (COALESCE(sum(l.amount_minor) FILTER (WHERE l.amount_minor > 0 AND l.posted_on < m.s), 0) / 3)::bigint::text AS pincome,
                COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on >= m.s
                   AND t.kind = 'investment_contribution'), 0)::text AS inv,
                (COALESCE(-sum(l.amount_minor) FILTER (WHERE l.amount_minor < 0 AND l.posted_on < m.s
                   AND t.kind = 'investment_contribution'), 0) / 3)::bigint::text AS pinv
           FROM analytics_lines l JOIN transactions t ON t.id = l.transaction_id CROSS JOIN m
          WHERE l.household_id = $1 AND l.posted_on >= m.s - interval '3 months' AND l.posted_on <= $2::date
            AND acct_visible(l.account_id, $3)`,
        [h, today, u],
      ),
      pool.query<{ payee: string; amount: string; posted_on: string }>(
        `SELECT t.payee, (-t.amount_minor)::text AS amount, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on
           FROM transactions t
          WHERE t.household_id = $1 AND acct_visible(t.account_id, $2) AND t.in_analytics
            AND t.amount_minor < 0 AND t.posted_on >= date_trunc('month', $3::date)
          ORDER BY t.amount_minor ASC LIMIT 1`,
        [h, u, today],
      ),
      pool.query<{ payee: string; amount: string }>(
        `SELECT t.payee, sum(-t.amount_minor)::text AS amount
           FROM transactions t
          WHERE t.household_id = $1 AND acct_visible(t.account_id, $2) AND t.in_analytics AND t.amount_minor < 0
            AND t.posted_on >= date_trunc('month', $3::date) AND t.payee <> ''
            AND NOT EXISTS (SELECT 1 FROM transactions o
                             WHERE o.household_id = t.household_id AND acct_visible(o.account_id, $2)
                               AND lower(o.payee) = lower(t.payee)
                               AND o.posted_on < date_trunc('month', $3::date)
                               AND o.posted_on >= date_trunc('month', $3::date) - interval '3 months')
          GROUP BY t.payee ORDER BY sum(-t.amount_minor) DESC LIMIT 3`,
        [h, u, today],
      ),
      pool.query<{ payee: string; amount: string; n: string; first_on: string }>(
        `SELECT t.payee, (-t.amount_minor)::text AS amount, count(*)::text AS n,
                to_char(min(t.posted_on),'YYYY-MM-DD') AS first_on
           FROM transactions t
          WHERE t.household_id = $1 AND acct_visible(t.account_id, $2) AND t.amount_minor < 0 AND t.in_analytics
            AND NOT t.is_split AND t.posted_on >= $3::date - 30 AND t.payee <> ''
          GROUP BY t.payee, t.amount_minor, t.account_id
         HAVING count(*) >= 2 AND max(t.posted_on) - min(t.posted_on) <= 3
          ORDER BY (-t.amount_minor) DESC LIMIT 3`,
        [h, u, today],
      ),
      pool.query<{ name: string; previous: string; now: string; on: string; currency: string }>(
        `SELECT s.name, c.previous_minor::text AS previous, c.new_minor::text AS now,
                to_char(c.effective_on,'YYYY-MM-DD') AS on, trim(s.currency) AS currency
           FROM recurring_price_changes c JOIN recurring_series s ON s.id = c.series_id
          WHERE c.household_id = $1 AND c.effective_on >= $3::date - 60 AND acct_visible(s.account_id, $2)
          ORDER BY c.effective_on DESC LIMIT 3`,
        [h, u, today],
      ),
      pool.query<{ liquid: string }>(
        `SELECT COALESCE(sum(b.balance_minor), 0)::text AS liquid
           FROM accounts a JOIN account_balances b ON b.account_id = a.id
          WHERE a.household_id = $1 AND a.kind IN ('bank','cash') AND NOT a.archived
            AND acct_visible(a.id, $2) AND trim(a.currency) = $3`,
        [h, u, cur],
      ),
      pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM transactions
          WHERE household_id = $1 AND category_id IS NULL AND NOT is_transfer AND NOT excluded AND NOT is_split
            AND acct_visible(account_id, $2)`,
        [h, u],
      ),
    ]);

    const out: Insight[] = [];
    const spent = BigInt(month.rows[0]?.spent ?? "0");
    const income = BigInt(month.rows[0]?.income ?? "0");
    const avgSpent = BigInt(month.rows[0]?.pspent ?? "0");
    const avgIncome = BigInt(month.rows[0]?.pincome ?? "0");
    // money put into investments is saved, not spent, when measuring what the household keeps
    const invested = BigInt(month.rows[0]?.inv ?? "0");
    const avgInvested = BigInt(month.rows[0]?.pinv ?? "0");

    // 1. a category running well above its usual
    const rising = byCat.rows
      .filter((r) => r.name)
      .map((r) => ({ name: r.name as string, cur: BigInt(r.cur), avg: BigInt(r.avg) }))
      .filter((r) => r.avg > 0n && r.cur * 2n >= r.avg * 3n && r.cur - r.avg >= spent / 20n)
      .sort((x, y) => Number(y.cur - y.avg - (x.cur - x.avg)))
      .slice(0, 2);
    for (const r of rising) {
      const pct = Number(((r.cur - r.avg) * 100n) / r.avg);
      out.push({
        id: `rise-${r.name}`,
        tone: "watch",
        title: `${r.name} is ${pct}% above your usual`,
        detail: `${c2(r.cur, cur)} so far this month, against about ${c2(r.avg, cur)} by this day in the last three months.`,
        evidence: "Spending in this category this month, against the same days of the previous three months.",
        link: "/transactions",
        ask: `Why is my ${r.name} spending higher than usual this month?`,
      });
    }

    // 2. the biggest single expense
    const big = biggest.rows[0];
    if (big && spent > 0n && BigInt(big.amount) * 100n >= spent * 20n)
      out.push({
        id: "biggest",
        tone: "info",
        title: `Your biggest expense this month was ${c2(big.amount, cur)}`,
        detail: `${cleanPayee(big.payee) || "A payment"} on ${big.posted_on}, which is ${Number((BigInt(big.amount) * 100n) / spent)}% of this month's spending.`,
        evidence: "The largest single outgoing transaction since the start of the month.",
        link: "/transactions",
        ask: "What was my biggest expense this month?",
      });

    // 3. somewhere new
    for (const p of payees.rows.slice(0, 2))
      if (BigInt(p.amount) * 100n >= spent * 5n && spent > 0n)
        out.push({
          id: `new-${p.payee}`,
          tone: "info",
          title: `New this month: ${cleanPayee(p.payee)}`,
          detail: `You have paid ${c2(p.amount, cur)} here, and had not in the last three months.`,
          evidence: "A payee with no payments in the three months before this one.",
          link: `/transactions?q=${encodeURIComponent(cleanPayee(p.payee))}`,
          ask: `What have I paid to ${cleanPayee(p.payee)}?`,
        });

    // 4. looks charged twice
    for (const d of dups.rows)
      out.push({
        id: `dup-${d.payee}-${d.amount}`,
        tone: "watch",
        title: `${cleanPayee(d.payee)} may have been charged twice`,
        detail: `${d.n} payments of ${c2(d.amount, cur)} within three days, starting ${d.first_on}.`,
        evidence: "Same payee, same amount and same account, within a three day window.",
        link: `/transactions?q=${encodeURIComponent(cleanPayee(d.payee))}`,
        ask: `Did ${cleanPayee(d.payee)} charge me twice?`,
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
        ask: `Which of my subscriptions got more expensive?`,
      });

    // 6. how this month's saving compares
    if (income > 0n && avgIncome > 0n) {
      const now = Number(((income - (spent - invested)) * 100n) / income);
      const before = Number(((avgIncome - (avgSpent - avgInvested)) * 100n) / avgIncome);
      if (Math.abs(now - before) >= 8)
        out.push({
          id: "saving-rate",
          tone: now > before ? "good" : "watch",
          title: `You are keeping ${now}% of income, ${now > before ? "up" : "down"} from about ${before}%`,
          detail: "This month so far, against the average of the three months before it.",
          evidence:
            "Income less spending (money put into investments counts as kept), this month against the three months before.",
          link: "/plan",
          ask: "How is my saving rate changing?",
        });
    }

    // 7. idle cash
    const liquid = BigInt(cash.rows[0]?.liquid ?? "0");
    if (avgSpent > 0n && liquid > avgSpent * 12n)
      out.push({
        id: "idle-cash",
        tone: "info",
        title: `You hold more than a year of spending in cash`,
        detail: `${c2(liquid, cur)} sits in bank and cash accounts. Six months is a common emergency fund; the rest could be put to work.`,
        evidence: "Bank and cash balances against your average monthly spending.",
        link: "/plan",
        ask: "Do I hold too much in cash?",
      });

    const un = Number(uncat.rows[0]?.n ?? 0);
    if (un > 0)
      out.push({
        id: "uncategorised",
        tone: "info",
        title: `${un} transaction${un === 1 ? "" : "s"} still need a category`,
        detail:
          "Sorting them sharpens every report and budget. Suggestions are offered as you open each one.",
        evidence: "Transactions with no category that are not transfers.",
        link: "/transactions?category=none",
        ask: "Which transactions need a category?",
      });

    return { asOf: today, currency: cur, insights: out };
  });
}
