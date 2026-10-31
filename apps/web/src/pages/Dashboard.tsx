import { DEFAULT_CURRENCY, formatLocale } from "@financer/core";
import {
  FileUp,
  Landmark,
  MoreVertical,
  Palette,
  Plus,
  Printer,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { CashflowChart } from "@/components/charts";
import { CashflowSankey, SpendingDonut } from "@/components/charts-flow";
import { CustomiseDashboard } from "@/components/home/CustomiseDashboard";
import {
  ComingUp,
  GettingStarted,
  gettingStartedVisible,
  Insights,
  LeftToSpend,
  PendingBlock,
  SinkingBlock,
  useHome,
} from "@/components/home/HomeBlocks";
import { MoneyText } from "@/components/money";
import { DataQualityNote } from "@/components/home/DataQualityNote";
import { NetWorthHistory } from "@/components/home/NetWorthHistory";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from "@/components/ui/menu";
import { Donut, DonutLegend, Trend } from "@/components/viz";
import { SIZE_CLASS, useDashboardLayout, widgetSize } from "@/lib/dashboard-layout";
import { dateLabel, fmt, monthLabel } from "@/lib/money";
import { useAccounts, useCategories, useDashboard, useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
export function DashboardPage() {
  const [months, setMonths] = useState<3 | 6 | 12>(6);
  const dash = useDashboard(months);
  const cats = useCategories();
  const accounts = useAccounts();
  const me = useMe();
  const home = useHome();
  const location = useLocation();
  const { layout, isLoading: layoutLoading, save, reset } = useDashboardLayout();
  const [customising, setCustomising] = useState(false);
  useEffect(() => {
    const widgetId = location.hash.startsWith("#dashboard-") ? location.hash.slice(11) : "";
    if (!widgetId) return;
    if (!layoutLoading && layout.hidden.includes(widgetId)) {
      save({ ...layout, hidden: layout.hidden.filter((id) => id !== widgetId) });
    }
    const timer = window.setTimeout(() => {
      document
        .querySelector(`[data-widget="${CSS.escape(widgetId)}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [layout, layoutLoading, location.hash, save]);

  if (dash.isPending || cats.isPending || accounts.isPending) return <DashboardSkeleton />;
  if (dash.isError || !dash.data) {
    return (
      <EmptyState
        icon={<TriangleAlert />}
        title={trl("We could not load your dashboard")}
        description={trl("Check your connection and try again.")}
        action={<Button onClick={() => dash.refetch()}>{trl("Try again")}</Button>}
      />
    );
  }

  const d = dash.data;
  const currency = d.currency;
  const catName = new Map((cats.data ?? []).map((c) => [c.id, c]));
  const acctName = new Map((accounts.data ?? []).map((a) => [a.id, a.name]));
  const thisMonth = d.cashflow[d.cashflow.length - 1];
  const income = BigInt(thisMonth?.incomeMinor ?? "0");
  const expense = BigInt(thisMonth?.expenseMinor ?? "0");
  // the server's definition of "kept" (investments count as kept), so every screen shows the same figure
  const saved = home.data ? BigInt(home.data.overview.savedMinor) : income - expense;
  const savingsPct = income > 0n ? Number((saved * 1000n) / income) / 10 : null;
  const empty = (accounts.data ?? []).length === 0;
  const listedSlices = d.spendingByCategory.map((c, i) => ({
    name: (c.categoryId ? catName.get(c.categoryId)?.name : undefined) ?? "Uncategorised",
    valueMinor: c.totalMinor,
    color: (c.categoryId ? catName.get(c.categoryId)?.color : undefined) ?? `var(--chart-${(i % 8) + 1})`,
  }));
  const spendSlices =
    BigInt(d.spendingOtherMinor) > 0n
      ? [
          ...listedSlices,
          { name: "Everything else", valueMinor: d.spendingOtherMinor, color: "var(--chart-8)" },
        ]
      : listedSlices;

  if (empty) {
    return (
      <>
        <PageHeader
          title={me.data ? trl("Welcome, {name}", { name: me.data.user.name.split(" ")[0] ?? "" }) : trl("Welcome")}
          description={trl("Let's get your first account in. It takes a minute.")}
        />
        <Card>
          <EmptyState
            icon={<Landmark />}
            title={trl("Add your first account")}
            description={trl("A bank account, a card, or cash. You can import a statement afterwards, or add transactions by hand.")}
            action={
              <Button asChild variant="primary">
                <Link to="/accounts?new=1">
                  <Plus aria-hidden="true" /> Add an account
                </Link>
              </Button>
            }
          />
        </Card>
      </>
    );
  }

  const h = home.data;
  const month = monthLabel(thisMonth?.month ?? "", "long");

  /** Each widget returns its content, or null when it has nothing to show (and then takes no space). */
  const render: Record<string, () => ReactNode> = {
    "getting-started": () => (h && gettingStartedVisible(h) ? <GettingStarted home={h} /> : null),
    "left-to-spend": () => (h ? <LeftToSpend home={h} /> : <Skeleton className="h-full min-h-48" />),
    "kpi-networth": () => (
      <Kpi
        label={trl("Net worth")}
        minor={d.netWorth.netMinor}
        currency={currency}
        hint={[
          `Assets ${shortFmt(d.netWorth.assetsMinor, currency)} · Debts ${shortFmt(d.netWorth.liabilitiesMinor, currency)}`,
          // how much of it could be spent now, and how much is locked in investments and property
          d.netWorth.liquidMinor && d.netWorth.lockedMinor && BigInt(d.netWorth.lockedMinor) > 0n
            ? `${shortFmt(d.netWorth.liquidMinor, currency)} spendable now · ${shortFmt(d.netWorth.lockedMinor, currency)} locked in investments and property`
            : "",
          // a figure that leans on an old exchange rate says so
          d.netWorth.rateAsOf && d.netWorth.rateAsOf < d.asOf
            ? `rates from ${dateLabel(d.netWorth.rateAsOf)}`
            : "",
          d.netWorth.otherCurrencyAccounts > 0
            ? `${d.netWorth.otherCurrencyAccounts} not counted (no rate)`
            : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      />
    ),
    "kpi-received": () => (
      <Kpi
        label={`Received, ${month}`}
        minor={income}
        currency={currency}
        tone="positive"
        trend={{ pct: pctChange(income, h?.overview.compare, "received"), goodWhen: "up" }}
      />
    ),
    "kpi-spent": () => {
      const o = h?.overview;
      const loans = BigInt(o?.loanPaymentsMinor ?? "0");
      const invested = BigInt(o?.investedMinor ?? "0");
      const parts = [
        loans > 0n ? `${shortFmt(loans.toString(), currency)} loan payments` : "",
        invested > 0n ? `${shortFmt(invested.toString(), currency)} invested` : "",
      ].filter(Boolean);
      return (
        <Kpi
          label={trl("Spent this month")}
          minor={expense}
          currency={currency}
          hint={parts.length > 0 ? `Includes ${parts.join(" and ")}` : undefined}
          trend={{ pct: pctChange(expense, h?.overview.compare, "spent"), goodWhen: "down" }}
        />
      );
    },
    "kpi-saved": () => (
      <Kpi
        label={trl("Saved this month")}
        minor={saved}
        currency={currency}
        hint={savingsPct === null ? "No income recorded yet" : `${savingsPct.toFixed(0)}% of income`}
        colored
      />
    ),
    "kpi-savings-rate": () => (
      <Kpi
        label={trl("Savings rate")}
        text={savingsPct === null ? "No income yet" : `${savingsPct.toFixed(0)}%`}
        hint="Share of this month's income you kept"
        tone={
          savingsPct !== null && savingsPct >= (home.data?.overview.goodSavingRatePct ?? 20)
            ? "positive"
            : undefined
        }
      />
    ),
    "kpi-due-week": () =>
      h ? (
        <Kpi
          label={trl("Due in 7 days")}
          minor={h.comingUp.windows.d7.payMinor}
          currency={currency}
          hint={`${h.comingUp.windows.d7.count} payment${h.comingUp.windows.d7.count === 1 ? "" : "s"}`}
        />
      ) : null,
    "kpi-overdue": () =>
      h ? (
        <Kpi
          label={trl("Overdue")}
          minor={h.overview.overdueMinor}
          currency={currency}
          hint={h.overview.overdueCount === 0 ? "Nothing is late" : `${h.overview.overdueCount} late`}
        />
      ) : null,
    "kpi-uncategorised": () => (
      <Kpi
        label={trl("Needs a category")}
        text={String(d.uncategorizedCount)}
        hint={d.uncategorizedCount === 0 ? "All sorted" : "Sort them for better reports"}
      />
    ),
    "coming-up": () => (h ? <ComingUp home={h} /> : null),
    insights: () => (h ? <Insights home={h} /> : null),
    pending: () => (h ? <PendingBlock home={h} /> : null),
    "sinking-funds": () => (h ? <SinkingBlock home={h} /> : null),
    "cashflow-chart": () => {
      // how the months in view went: encouraging when most were kept in, plain when spending ran ahead. Only
      // completed months: the last row is this month so far, and a salary due on the 25th is not a shortfall on the 10th
      const rows = d.cashflow
        .slice(0, -1)
        .filter((r) => BigInt(r.incomeMinor) > 0n || BigInt(r.expenseMinor) > 0n);
      // the same "kept" as the Saved figure above (money put into investments counts as kept), month by month
      const keptOf = (r: (typeof rows)[number]) =>
        BigInt(r.keptMinor ?? (BigInt(r.incomeMinor) - BigInt(r.expenseMinor)).toString());
      const over = rows.filter((r) => keptOf(r) < 0n).length;
      const inTotal = rows.reduce((t, r) => t + BigInt(r.incomeMinor), 0n);
      const keptTotal = rows.reduce((t, r) => t + keptOf(r), 0n);
      const keptPct = inTotal > 0n ? Number((keptTotal * 1000n) / inTotal) / 10 : null;
      const goodPct = home.data?.overview.goodSavingRatePct ?? 20;
      return (
        <Card>
          <CardHeader
            title={trl("Money in and out")}
            description={trl("Transfers between your own accounts are not counted.")}
            action={
              <div role="radiogroup" aria-label={trl("Months shown")} className="flex gap-1">
                {([3, 6, 12] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={months === n}
                    onClick={() => setMonths(n)}
                    className={cn(
                      "min-h-8 cursor-pointer rounded-full border px-2.5 text-xs font-medium",
                      months === n
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border hover:bg-accent",
                    )}
                  >
                    {n}M
                  </button>
                ))}
              </div>
            }
          />
          <CardBody>
            <CashflowChart data={d.cashflow} currency={currency} />
            {keptPct !== null && rows.length > 0 ? (
              <p
                className={cn(
                  "mt-3 flex items-start gap-1.5 text-sm",
                  keptPct >= goodPct / 2 && over === 0
                    ? "text-success-ink"
                    : over > 0
                      ? "text-warning"
                      : "text-muted-foreground",
                )}
              >
                <Trend pct={keptPct} suffix=" of income kept" />
                <span>
                  {over === 0
                    ? `Over these ${rows.length} months you spent less than you earned each time.`
                    : `Spending ran ahead of income in ${over} of the last ${rows.length} months.`}
                </span>
              </p>
            ) : null}
          </CardBody>
        </Card>
      );
    },
    "networth-mix": () => {
      const KIND: Record<string, string> = {
        bank: "Bank and cash",
        cash: "Bank and cash",
        investment: "Investments",
        crypto: "Investments",
        property: "Property",
        vehicle: "Vehicles and other",
        other_asset: "Vehicles and other",
        other: "Vehicles and other",
      };
      const sums = new Map<string, number>();
      for (const a of accounts.data ?? []) {
        const home = BigInt(
          (a as { homeBalanceMinor?: string | null }).homeBalanceMinor ??
            (a.currency === currency ? a.balanceMinor : "0"),
        );
        const name = KIND[a.kind];
        if (!name || home <= 0n) continue;
        sums.set(name, (sums.get(name) ?? 0) + Number(home) / 100);
      }
      for (const b of d.netWorth.breakdown ?? []) {
        if (b.key === "accounts" || BigInt(b.valueMinor) <= 0n) continue;
        const name = b.key === "properties" ? "Property" : b.label;
        sums.set(name, (sums.get(name) ?? 0) + Number(BigInt(b.valueMinor)) / 100);
      }
      const slices = [...sums.entries()]
        .sort((x, y) => y[1] - x[1])
        .map(([name, value], i) => ({ name, value, color: `var(--chart-${(i % 8) + 1})` }));
      if (slices.length === 0) return null;
      return (
        <Card>
          <CardHeader title={trl("What you own")} description={trl("By kind, before what you owe.")} />
          <CardBody className="grid items-center gap-4 sm:grid-cols-2">
            <Donut
              slices={slices}
              centreLabel="Own"
              centreValue={shortFmt(d.netWorth.assetsMinor, currency)}
              summary={`You own ${fmt(d.netWorth.assetsMinor, currency)}: ${slices.map((s) => `${s.name} ${Math.round((s.value / slices.reduce((t, x) => t + x.value, 0)) * 100)}%`).join(", ")}.`}
            />
            <div>
              <DonutLegend slices={slices} />
              {BigInt(d.netWorth.liabilitiesMinor) > 0n ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  You owe <MoneyText minor={d.netWorth.liabilitiesMinor} currency={currency} tone="plain" />,
                  so you are worth{" "}
                  <MoneyText
                    minor={d.netWorth.netMinor}
                    currency={currency}
                    tone="plain"
                    className="font-semibold"
                  />
                  .
                </p>
              ) : null}
            </div>
          </CardBody>
        </Card>
      );
    },
    "networth-history": () => <NetWorthHistory />,
    "spending-donut": () => (
      <Card>
        <CardHeader title={trl("Where it went")} description={`${month}, by category`} />
        <CardBody>
          {d.spendingByCategory.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{trl("No spending recorded this month.")}</p>
          ) : (
            <SpendingDonut rows={spendSlices} currency={currency} />
          )}
        </CardBody>
      </Card>
    ),
    "flow-sankey": () =>
      d.spendingByCategory.length > 0 ? (
        <Card>
          <CardHeader
            title={trl("Where this month's money flowed")}
            description={trl("What came in, and where it went or stayed.")}
          />
          <CardBody>
            <CashflowSankey receivedMinor={income.toString()} rows={spendSlices} currency={currency} />
          </CardBody>
        </Card>
      ) : null,
    accounts: () => (
      <Card>
        <CardHeader
          title={trl("Accounts")}
          action={
            <Button asChild variant="ghost" size="sm">
              <Link to="/accounts">{trl("All accounts")}</Link>
            </Button>
          }
        />
        <CardBody>
          <ul className="divide-y divide-border">
            {d.accounts.map((a) => (
              <li key={a.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{a.name}</span>
                  <span className="block text-xs capitalize text-muted-foreground">
                    {a.kind.replace("_", " ")}
                  </span>
                </span>
                <MoneyText minor={a.balanceMinor} currency={a.currency} tone="auto" />
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    ),
    "latest-activity": () => (
      <Card>
        <CardHeader
          title={trl("Latest activity")}
          action={
            <Button asChild variant="ghost" size="sm">
              <Link to="/transactions">{trl("View all")}</Link>
            </Button>
          }
        />
        <CardBody>
          {d.recent.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {trl("Nothing yet. Add a transaction or import a statement.")}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {d.recent.map((t) => (
                <li key={t.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      {t.payeeClean || t.payee || "(no description)"}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {dateLabel(t.postedOn)} · {acctName.get(t.accountId) ?? "Account"}
                      {t.categoryId ? ` · ${catName.get(t.categoryId)?.name ?? ""}` : ""}
                    </span>
                  </span>
                  <MoneyText minor={t.amountMinor} currency={currency} noSign />
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    ),
  };

  const hidden = new Set(layout.hidden);
  const shown = layout.order
    .filter((id) => !hidden.has(id) && render[id])
    .map((id) => ({ id, node: render[id]?.() }))
    .filter((w) => w.node !== null && w.node !== undefined);

  return (
    <>
      <PageHeader
        title={trl("Welcome back, {name}", { name: me.data?.user.name.trim().split(/\s+/)[0] || trl("there") })}
        description={trl("As of {date}", { date: dateLabel(d.asOf) })}
        actions={
          <>
            <Button asChild variant="primary">
              <Link to="/transactions?new=1">
                <Plus aria-hidden="true" /> Add transaction
              </Link>
            </Button>
            <DropdownMenu>
              <Tooltip content={trl("Dashboard options")}>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="icon" aria-label={trl("Dashboard options")}>
                    <MoreVertical />
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setCustomising(true)}>
                  <Palette aria-hidden="true" /> Customise dashboard
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => reset()}>
                  <RotateCcw aria-hidden="true" /> Back to the default layout
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => window.print()}>
                  <Printer aria-hidden="true" /> Print
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button asChild variant="secondary">
              <Link to="/import">
                <FileUp aria-hidden="true" /> Import statement
              </Link>
            </Button>
          </>
        }
      />

      <DataQualityNote quality={h?.dataQuality} asOf={d.asOf} />

      {shown.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Palette />}
            title={trl("Your dashboard is empty")}
            description={trl("You have hidden everything. Choose what you would like to see.")}
            action={
              <Button variant="primary" onClick={() => setCustomising(true)}>
                {trl("Customise dashboard")}
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="@container">
          {/* dense flow fills any gap a wide card would leave; every card stretches to its row */}
          <div
            className="grid grid-cols-12 gap-3 [grid-auto-flow:row_dense] sm:gap-4"
            data-section="dashboard-widgets"
          >
            {shown.map((w) => (
              <section
                key={w.id}
                data-widget={w.id}
                id={`dashboard-${w.id}`}
                className={cn("min-w-0 empty:hidden [&>*]:h-full", SIZE_CLASS[widgetSize(layout, w.id)])}
              >
                {w.node}
              </section>
            ))}
          </div>
        </div>
      )}

      <CustomiseDashboard
        open={customising}
        onOpenChange={setCustomising}
        layout={layout}
        onChange={(l) => save(l)}
        onReset={() => reset()}
      />
    </>
  );
}

/** Percent change on last month up to the same day; null when there is nothing fair to compare. */
function pctChange(
  now: bigint,
  compare: { receivedSameDaysMinor: string; spentSameDaysMinor: string; reliable: boolean } | undefined,
  which: "received" | "spent",
): number | null {
  if (!compare?.reliable) return null;
  const before = BigInt(which === "received" ? compare.receivedSameDaysMinor : compare.spentSameDaysMinor);
  if (before <= 0n) return null;
  return Number(((now - before) * 1000n) / before) / 10;
}

function shortFmt(minor: string, currency: string): string {
  return new Intl.NumberFormat(formatLocale(currency), {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(Number(BigInt(minor)) / 100);
}

function Kpi({
  label,
  minor,
  text,
  currency,
  hint,
  tone,
  colored,
  trend,
}: {
  label: string;
  minor?: string | bigint;
  /** a plain value (a count or a percentage) instead of money */
  text?: string;
  currency?: string;
  hint?: string;
  tone?: "positive";
  colored?: boolean;
  /** change on last month at the same point in the month, and which direction is good news */
  trend?: { pct: number | null; goodWhen: "up" | "down" } | undefined;
}) {
  const v = minor === undefined ? 0n : BigInt(minor);
  return (
    <Card className="h-full p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p
        className={cn(
          "tnum mt-1 text-xl font-semibold tracking-tight sm:text-2xl",
          tone === "positive" && "text-success",
          colored && v < 0n && "text-danger",
          colored && v > 0n && "text-success",
        )}
      >
        {text !== undefined ? (
          text
        ) : (
          <MoneyText
            minor={v}
            currency={currency ?? DEFAULT_CURRENCY}
            tone="plain"
            className="font-semibold"
          />
        )}
      </p>
      {trend && trend.pct !== null ? (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Trend pct={trend.pct} goodWhen={trend.goodWhen} /> vs last month so far
        </p>
      ) : null}
      {hint ? <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label={trl("Loading dashboard")}>
      <Skeleton className="h-9 w-56" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-72" />
    </div>
  );
}
