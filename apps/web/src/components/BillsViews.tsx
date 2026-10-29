import { DEFAULT_CURRENCY, formatLocale } from "@financer/core";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { fmt } from "@/lib/money";
import { useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { MoneyText } from "./money";
import { Button } from "./ui/button";
import { Card, CardBody, CardHeader, Skeleton } from "./ui/card";

import { trl } from "@/lib/i18n";
interface CalItem {
  id: string;
  name: string;
  kind: string;
  currency: string;
  dueOn: string;
  state: string;
  expectedMinor: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const monthStart = (ym: string) => `${ym}-01`;
function monthEnd(ym: string): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return `${ym}-${pad(new Date(y, m, 0).getDate())}`;
}
function shift(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const STATE_WORD: Record<string, string> = {
  paid: "paid",
  overdue: "overdue",
  due: "due soon",
  upcoming: "upcoming",
  skipped: "skipped",
  missed: "missed",
};

/** A month at a glance: every due date in its day. Real table markup, so screen readers get rows and cells. */
export function BillsCalendar() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("en-CA").slice(0, 7));
  const feed = useQuery({
    queryKey: ["bills", "calendar", month],
    queryFn: () =>
      api<{ items: CalItem[]; today: string }>("/api/recurring/bills", {
        query: { from: monthStart(month), to: monthEnd(month) },
      }),
  });
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const days = new Date(y, m, 0).getDate();
  const cells: (number | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const byDay = new Map<string, CalItem[]>();
  for (const it of feed.data?.items ?? []) byDay.set(it.dueOn, [...(byDay.get(it.dueOn) ?? []), it]);
  const today = feed.data?.today ?? "";
  const label = first.toLocaleDateString(formatLocale(DEFAULT_CURRENCY), { month: "long", year: "numeric" });

  return (
    <Card>
      <CardHeader
        title={label}
        description={trl("Bills and subscriptions by the day they fall due.")}
        action={
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="icon"
              aria-label={trl("Previous month")}
              onClick={() => setMonth(shift(month, -1))}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="secondary"
              size="icon"
              aria-label={trl("Next month")}
              onClick={() => setMonth(shift(month, 1))}
            >
              <ChevronRight />
            </Button>
          </div>
        }
      />
      <CardBody>
        {feed.isPending ? (
          <Skeleton className="h-80" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] table-fixed border-collapse text-sm">
              <caption className="sr-only">{`Payments due in ${label}`}</caption>
              <thead>
                <tr>
                  {WEEK.map((d) => (
                    <th
                      key={d}
                      scope="col"
                      className="pb-2 text-left text-xs font-medium text-muted-foreground"
                    >
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={`${month}-w${week.find(Boolean) ?? 0}`}>
                    {week.map((d, i) => {
                      const iso = d ? `${month}-${pad(d)}` : "";
                      const items = d ? (byDay.get(iso) ?? []) : [];
                      return (
                        <td
                          key={`${iso || "blank"}-${i}`}
                          className={cn(
                            "h-24 border border-border/70 p-1 align-top",
                            !d && "bg-muted/40",
                            iso === today && "bg-primary-soft",
                          )}
                        >
                          {d ? (
                            <>
                              <span
                                className={cn(
                                  "mb-0.5 block text-xs",
                                  iso === today ? "font-semibold text-primary-text" : "text-muted-foreground",
                                )}
                              >
                                {d}
                                {iso === today ? <span className="sr-only"> {trl("(today)")}</span> : null}
                              </span>
                              <ul className="space-y-0.5">
                                {items.slice(0, 3).map((it) => (
                                  <li
                                    key={it.id}
                                    className={cn(
                                      "truncate rounded px-1 py-0.5 text-caption leading-tight",
                                      it.kind === "income"
                                        ? "bg-success-soft text-success"
                                        : it.state === "overdue" || it.state === "missed"
                                          ? "bg-danger-soft text-danger"
                                          : it.state === "paid"
                                            ? "bg-muted text-muted-foreground line-through"
                                            : "bg-warning-soft text-warning",
                                    )}
                                    title={`${it.name}: ${fmt(it.expectedMinor, it.currency)} (${STATE_WORD[it.state] ?? it.state})`}
                                  >
                                    {it.name}
                                    <span className="sr-only">
                                      , {fmt(it.expectedMinor, it.currency)},{" "}
                                      {STATE_WORD[it.state] ?? it.state}
                                    </span>
                                  </li>
                                ))}
                                {items.length > 3 ? (
                                  <li className="px-1 text-caption text-muted-foreground">
                                    +{items.length - 3} more
                                  </li>
                                ) : null}
                              </ul>
                            </>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

interface SeriesLite {
  id: string;
  name: string;
  kind: string;
  status: string;
  currency: string;
  monthlyEquivalentMinor: string;
}

/** What comes in each month against what is already committed, so the rest is plainly "yours to plan". */
export function IncomePlan({ series }: { series: SeriesLite[] }) {
  const me = useMe();
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const live = series.filter((s) => s.status === "active" && s.currency === currency);
  const income = live.filter((s) => s.kind === "income");
  const committed = live.filter((s) => s.kind !== "income");
  const sum = (xs: SeriesLite[]) => xs.reduce((t, s) => t + BigInt(s.monthlyEquivalentMinor), 0n);
  const inTotal = sum(income);
  const outTotal = sum(committed);
  const free = inTotal - outTotal;
  const share = (v: bigint, whole: bigint) =>
    whole > 0n ? Math.min(100, Number((v * 1000n) / whole) / 10) : 0;
  const skipped = series.filter((s) => s.status === "active" && s.currency !== currency).length;

  return (
    <div className="space-y-4">
      <section aria-label={trl("Monthly income plan")} className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-sm text-muted-foreground">{trl("Expected each month")}</p>
          <p className="tnum mt-1 text-2xl font-semibold text-success">
            <MoneyText minor={inTotal} currency={currency} tone="plain" className="font-semibold" />
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-muted-foreground">{trl("Already committed")}</p>
          <p className="tnum mt-1 text-2xl font-semibold">
            <MoneyText minor={outTotal} currency={currency} tone="plain" className="font-semibold" />
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-muted-foreground">{trl("Left to plan")}</p>
          <p className={cn("tnum mt-1 text-2xl font-semibold", free < 0n && "text-danger")}>
            <MoneyText minor={free} currency={currency} tone="plain" className="font-semibold" />
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {free < 0n
              ? "Commitments are larger than expected income."
              : "After bills, subscriptions and instalments."}
          </p>
        </Card>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <PlanList
          title={trl("Money coming in")}
          empty="No income is tracked yet. Add your salary as a recurring income."
          rows={income}
          total={inTotal}
          currency={currency}
          share={share}
        />
        <PlanList
          title={trl("Money already spoken for")}
          empty="No bills, subscriptions or instalments yet."
          rows={committed}
          total={outTotal}
          currency={currency}
          share={share}
        />
      </div>
      {skipped > 0 ? (
        <p className="text-sm text-muted-foreground">
          {skipped} item{skipped === 1 ? " is" : "s are"} in another currency and not counted here.
        </p>
      ) : null}
    </div>
  );
}

function PlanList({
  title,
  empty,
  rows,
  total,
  currency,
  share,
}: {
  title: string;
  empty: string;
  rows: SeriesLite[];
  total: bigint;
  currency: string;
  share: (v: bigint, whole: bigint) => number;
}) {
  return (
    <Card>
      <CardHeader title={title} description={trl("Each converted to a monthly amount.")} />
      <CardBody>
        {rows.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="space-y-3">
            {[...rows]
              .sort((a, b) => Number(BigInt(b.monthlyEquivalentMinor) - BigInt(a.monthlyEquivalentMinor)))
              .map((r) => (
                <li key={r.id}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate">{r.name}</span>
                    <MoneyText minor={r.monthlyEquivalentMinor} currency={currency} tone="plain" />
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div
                      className="h-full rounded-full bg-brand"
                      style={{ width: `${Math.max(2, share(BigInt(r.monthlyEquivalentMinor), total))}%` }}
                    />
                  </div>
                </li>
              ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
