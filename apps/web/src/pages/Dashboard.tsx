import { ArrowRight, FileUp, Landmark, Plus, Printer, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import { CashflowChart } from "@/components/charts";
import { ComingUp, GettingStarted, Insights, LeftToSpend, useHome } from "@/components/home/HomeBlocks";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { dateLabel, monthLabel } from "@/lib/money";
import { useAccounts, useCategories, useDashboard, useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";

export function DashboardPage() {
  const dash = useDashboard(6);
  const cats = useCategories();
  const accounts = useAccounts();
  const me = useMe();
  const home = useHome();

  if (dash.isPending || cats.isPending || accounts.isPending) return <DashboardSkeleton />;
  if (dash.isError || !dash.data) {
    return (
      <EmptyState
        icon={<TriangleAlert />}
        title="We could not load your dashboard"
        description="Check your connection and try again."
        action={<Button onClick={() => dash.refetch()}>Try again</Button>}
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
  const saved = income - expense;
  const savingsPct = income > 0n ? Number((saved * 1000n) / income) / 10 : null;
  const empty = (accounts.data ?? []).length === 0;
  const totalSpend = d.spendingByCategory.reduce((s, c) => s + BigInt(c.totalMinor), 0n);

  if (empty) {
    return (
      <>
        <PageHeader
          title={`Welcome${me.data ? `, ${me.data.user.name.split(" ")[0]}` : ""}`}
          description="Let's get your first account in. It takes a minute."
        />
        <Card>
          <EmptyState
            icon={<Landmark />}
            title="Add your first account"
            description="A bank account, a card, or cash. You can import a statement afterwards, or add transactions by hand."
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

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`As of ${dateLabel(d.asOf)}`}
        actions={
          <>
            <Button variant="secondary" className="hidden sm:inline-flex" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print
            </Button>
            <Button asChild variant="secondary">
              <Link to="/import">
                <FileUp aria-hidden="true" /> Import statement
              </Link>
            </Button>
            <Button asChild variant="primary">
              <Link to="/transactions?new=1">
                <Plus aria-hidden="true" /> Add transaction
              </Link>
            </Button>
          </>
        }
      />

      {home.data ? <GettingStarted home={home.data} /> : null}

      <section aria-label="Where you stand this month" className="grid gap-3 lg:grid-cols-5">
        <div className="lg:col-span-2">
          {home.data ? <LeftToSpend home={home.data} /> : <Skeleton className="h-full min-h-48" />}
        </div>
        <div className="grid grid-cols-2 gap-3 lg:col-span-3">
          <Kpi
            label="Net worth"
            minor={d.netWorth.netMinor}
            currency={currency}
            hint={`Assets ${shortFmt(d.netWorth.assetsMinor, currency)} · Debts ${shortFmt(d.netWorth.liabilitiesMinor, currency)}`}
          />
          <Kpi
            label={`Received, ${monthLabel(thisMonth?.month ?? "", "long")}`}
            minor={income}
            currency={currency}
            tone="positive"
          />
          <Kpi label="Spent this month" minor={expense} currency={currency} signedTone="negative" />
          <Kpi
            label="Saved this month"
            minor={saved}
            currency={currency}
            hint={savingsPct === null ? "No income recorded yet" : `${savingsPct.toFixed(0)}% of income`}
            colored
          />
        </div>
      </section>

      {home.data ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <ComingUp home={home.data} />
          <Insights home={home.data} />
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader
            title="Money in and out"
            description="Last 6 months. Transfers between your own accounts are not counted."
          />
          <CardBody>
            <CashflowChart data={d.cashflow} currency={currency} />
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Where it went"
            description={`${monthLabel(thisMonth?.month ?? "", "long")}, by category`}
          />
          <CardBody>
            {d.spendingByCategory.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No spending recorded this month.
              </p>
            ) : (
              <ul className="space-y-3">
                {d.spendingByCategory.slice(0, 7).map((s, i) => {
                  const c = s.categoryId ? catName.get(s.categoryId) : undefined;
                  const pct = totalSpend > 0n ? Number((BigInt(s.totalMinor) * 1000n) / totalSpend) / 10 : 0;
                  return (
                    <li key={s.categoryId ?? "none"}>
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ background: c?.color ?? `var(--chart-${(i % 8) + 1})` }}
                            aria-hidden="true"
                          />
                          <span className="truncate">{c?.name ?? "Uncategorised"}</span>
                        </span>
                        <span className="tnum shrink-0 font-medium">
                          <MoneyText minor={s.totalMinor} currency={currency} tone="plain" />
                          <span className="ml-2 text-muted-foreground">{pct.toFixed(0)}%</span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.max(2, pct)}%`,
                            background: c?.color ?? `var(--chart-${(i % 8) + 1})`,
                          }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Accounts"
            action={
              <Button asChild variant="ghost" size="sm">
                <Link to="/accounts">All accounts</Link>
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
                  <MoneyText minor={a.balanceMinor} currency={a.currency} tone="plain" />
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Latest activity"
            action={
              <Button asChild variant="ghost" size="sm">
                <Link to="/transactions">View all</Link>
              </Button>
            }
          />
          <CardBody>
            {d.recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Nothing yet. Add a transaction or import a statement.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {d.recent.map((t) => (
                  <li key={t.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {t.payee || "(no description)"}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {dateLabel(t.postedOn)} · {acctName.get(t.accountId) ?? "Account"}
                        {t.categoryId ? ` · ${catName.get(t.categoryId)?.name ?? ""}` : ""}
                      </span>
                    </span>
                    <MoneyText minor={t.amountMinor} currency={currency} showIcon />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function shortFmt(minor: string, currency: string): string {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(Number(BigInt(minor)) / 100);
}

function Kpi({
  label,
  minor,
  currency,
  hint,
  tone,
  signedTone,
  colored,
}: {
  label: string;
  minor: string | bigint;
  currency: string;
  hint?: string;
  tone?: "positive";
  signedTone?: "negative";
  colored?: boolean;
}) {
  const v = BigInt(minor);
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p
        className={cn(
          "tnum mt-1 text-xl font-semibold tracking-tight sm:text-2xl",
          tone === "positive" && "text-success",
          colored && v < 0n && "text-danger",
          colored && v > 0n && "text-success",
        )}
      >
        {signedTone === "negative" ? (
          <MoneyText minor={v} currency={currency} tone="plain" className="font-semibold" />
        ) : (
          <MoneyText minor={v} currency={currency} tone="plain" className="font-semibold" />
        )}
      </p>
      {hint ? <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading dashboard">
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
