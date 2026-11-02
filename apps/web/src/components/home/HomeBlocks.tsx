import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, CircleAlert, Lightbulb, ThumbsUp, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { MoneyText } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { dateLabel, fmt } from "@/lib/money";
import { homeQuery } from "@/lib/queries";
import { getWalk, startGuide, useWalk } from "@/lib/walkthrough-store";
import { WALKTHROUGHS } from "@/lib/walkthroughs";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
export interface Home {
  currency: string;
  asOf: string;
  month: string;
  overview: {
    receivedMinor: string;
    /** what counts against the budget (or against income when there is no budget) */
    spentMinor: string;
    /** everything spent this month, and the part of it outside any budget */
    totalSpentMinor?: string;
    outsideBudgetsMinor?: string;
    /** bills still to pay that belong to no budget */
    otherBillsToPayMinor?: string;
    /** the household's own idea of a good share of income to keep */
    goodSavingRatePct?: number;
    /** one-time purchases, left out of averages and budgets on purpose */
    oneTimeMinor?: string;
    /** last month up to the same day, to compare like with like */
    compare?: { receivedSameDaysMinor: string; spentSameDaysMinor: string; reliable: boolean };
    /** what was kept: money put into investments counts as kept, not spent */
    savedMinor: string;
    investedMinor?: string;
    loanPaymentsMinor?: string;
    everydaySpentMinor?: string;
    stillToPayMinor: string;
    basis: "budget" | "income";
    envelopeMinor: string;
    leftToSpendMinor: string;
    overdueCount: number;
    overdueMinor: string;
  };
  comingUp: {
    windows: Record<
      "d7" | "d30" | "d60" | "d90",
      {
        payMinor: string;
        receiveMinor: string;
        count: number;
        /** how many of `count` are in another currency and left out of the sums */
        otherCurrency?: number;
        /** what would be left in bank and cash after these */
        projectedMinor?: string;
        /** the lowest bank and cash gets before the end of the window, and the day, if every bill is paid and income arrives on its day */
        lowestMinor?: string;
        lowestOn?: string;
      }
    >;
    items: {
      id: string;
      name: string;
      kind: string;
      dueOn: string;
      amountMinor: string;
      currency: string;
      inDays: number;
    }[];
  };
  insights: {
    id: string;
    tone: "good" | "watch" | "info";
    title: string;
    detail: string;
    evidence: string;
    link: string;
  }[];
  pending: { receivableMinor: string; payableMinor: string; count: number; overdue: number };
  /** how far to trust the totals (payments left out, unsorted share, how recent the books are) */
  dataQuality?: import("@/lib/data-quality").DataQualityInfo;
  sinkingFunds: {
    id: string;
    name: string;
    targetMinor: string;
    savedMinor: string;
    targetOn: string | null;
    percent: number;
  }[];
  setup: {
    steps: { id: string; done: boolean; title: string; link: string; optional?: boolean }[];
  };
}

export function useHome() {
  return useQuery(homeQuery);
}

/** The one number most people open the app for. */
export function LeftToSpend({ home }: { home: Home }) {
  const o = home.overview;
  const left = BigInt(o.leftToSpendMinor);
  const envelope = BigInt(o.envelopeMinor);
  const used = BigInt(o.spentMinor) + BigInt(o.stillToPayMinor);
  const usedPct = envelope > 0n ? Math.min(100, Number((used * 1000n) / envelope) / 10) : used > 0n ? 100 : 0;
  const over = left < 0n;
  return (
    <section
      aria-labelledby="left-to-spend-title"
      data-section="left-to-spend"
      className="flex h-full flex-col justify-between rounded-lg border border-border bg-card p-5 shadow-card"
    >
      <div>
        <h2 id="left-to-spend-title" className="text-sm font-medium text-muted-foreground">
          {trl("Left to spend this month")}
        </h2>
        <p
          className={cn(
            "tnum mt-2 text-4xl font-semibold tracking-tight sm:text-5xl",
            over ? "text-danger" : "text-foreground",
          )}
        >
          <MoneyText minor={left} currency={home.currency} tone="plain" className="font-semibold" />
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {over
            ? "You are over for the month. Bills still to come are included."
            : o.basis === "budget"
              ? "What is left of your budgets, after everything you have spent this month (inside them or not) and the bills still to pay that have a budget. Bills with no budget are shown beside it."
              : "What came in this month, less what you have spent and the bills still to pay. Set a budget for a firmer number."}
        </p>
      </div>
      <div className="mt-5">
        <div
          className="h-2 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`${usedPct.toFixed(0)}% of ${o.basis === "budget" ? "your budget" : "this month's income"} is spent or spoken for`}
        >
          <div
            className={cn("h-full rounded-full", over ? "bg-danger" : "bg-brand")}
            style={{ width: `${Math.max(usedPct, used > 0n ? 2 : 0)}%` }}
          />
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">{o.basis === "budget" ? "Budget" : "Received"}</dt>
            <dd>
              <MoneyText minor={o.envelopeMinor} currency={home.currency} tone="plain" />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">
              {o.basis === "budget" ? "Spent in budgets" : "Spent"}
            </dt>
            <dd>
              <MoneyText minor={o.spentMinor} currency={home.currency} tone="plain" />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{trl("Bills to pay")}</dt>
            <dd>
              <MoneyText minor={o.stillToPayMinor} currency={home.currency} tone="plain" />
            </dd>
          </div>
        </dl>
        {o.basis === "budget" && BigInt(o.outsideBudgetsMinor ?? "0") > 0n ? (
          <p className="mt-3 text-xs text-muted-foreground" data-note="outside-budgets">
            Another <MoneyText minor={o.outsideBudgetsMinor ?? "0"} currency={home.currency} tone="plain" />{" "}
            was spent outside your budgets this month; it is already taken off the figure above.
          </p>
        ) : null}
        {BigInt(o.oneTimeMinor ?? "0") > 0n ? (
          <p className="mt-1 text-xs text-muted-foreground" data-note="one-time">
            <MoneyText minor={o.oneTimeMinor ?? "0"} currency={home.currency} tone="plain" /> of one-time
            purchases this month are not counted in these figures.
          </p>
        ) : null}
        {o.basis === "budget" && BigInt(o.otherBillsToPayMinor ?? "0") > 0n ? (
          <p className="mt-1 text-xs text-muted-foreground" data-note="other-bills">
            <MoneyText minor={o.otherBillsToPayMinor ?? "0"} currency={home.currency} tone="plain" /> of bills
            that are not in a budget are still to pay.
          </p>
        ) : null}
      </div>
    </section>
  );
}

const KIND_WORD: Record<string, string> = {
  bill: "Bill",
  subscription: "Subscription",
  installment: "Instalment",
  income: "Income",
};

/** What is due, and what is expected, in the next 7, 30 or 60 days. */
export function ComingUp({ home }: { home: Home }) {
  const [tab, setTab] = useState<"d7" | "d30" | "d60" | "d90">("d30");
  const days = { d7: 7, d30: 30, d60: 60, d90: 90 } as const;
  const w = home.comingUp.windows[tab];
  const items = home.comingUp.items.filter((i) => i.inDays <= days[tab]);
  const o = home.overview;
  return (
    <Card data-section="coming-up">
      <CardHeader
        title={trl("Coming up")}
        description={trl("Bills, subscriptions and expected income.")}
        action={
          <Button asChild variant="ghost" size="sm">
            <Link to="/bills">{trl("All bills")}</Link>
          </Button>
        }
      />
      <CardBody>
        {o.overdueCount > 0 ? (
          <p
            role="status"
            className="mb-3 flex items-center gap-2 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger"
          >
            <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
            {o.overdueCount} overdue,{" "}
            <MoneyText minor={o.overdueMinor} currency={home.currency} tone="plain" className="text-danger" />
            <Link to="/bills" className="ml-auto underline underline-offset-2">
              {trl("Review")}
            </Link>
          </p>
        ) : null}
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList aria-label={trl("How far ahead")}>
            <TabsTrigger value="d7">{trl("7 days")}</TabsTrigger>
            <TabsTrigger value="d30">{trl("30 days")}</TabsTrigger>
            <TabsTrigger value="d60">{trl("60 days")}</TabsTrigger>
            <TabsTrigger value="d90">{trl("90 days")}</TabsTrigger>
          </TabsList>
          <TabsContent value={tab} className="mt-3 outline-none">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div className="rounded-md bg-muted px-3 py-2">
                <dt className="text-xs text-muted-foreground">{trl("To pay")}</dt>
                <dd className="text-base font-semibold">
                  <MoneyText minor={w.payMinor} currency={home.currency} tone="plain" />
                </dd>
              </div>
              <div className="rounded-md bg-muted px-3 py-2">
                <dt className="text-xs text-muted-foreground">{trl("Expected in")}</dt>
                <dd className="text-base font-semibold">
                  <MoneyText minor={w.receiveMinor} currency={home.currency} tone="plain" />
                </dd>
              </div>
              {w.projectedMinor !== undefined ? (
                <div className="col-span-2 rounded-md bg-muted px-3 py-2 sm:col-span-1">
                  <dt className="text-xs text-muted-foreground">{trl("Left in accounts after")}</dt>
                  <dd className="text-base font-semibold">
                    <MoneyText minor={w.projectedMinor} currency={home.currency} tone="plain" />
                  </dd>
                </div>
              ) : null}
            </dl>
            {w.lowestMinor !== undefined && w.lowestOn ? (
              BigInt(w.lowestMinor) < 0n ? (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-danger-ink" role="status">
                  <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {trl("You may be short on {date}: bank and cash could go down to {amount} before money arrives.", {
                      date: dateLabel(w.lowestOn),
                      amount: fmt(w.lowestMinor, home.currency),
                    })}
                  </span>
                </p>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">
                  {trl("The lowest it gets is {amount}, on {date}.", { amount: fmt(w.lowestMinor, home.currency), date: dateLabel(w.lowestOn) })}
                </p>
              )
            ) : null}
            {(w.otherCurrency ?? 0) > 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {w.otherCurrency} of these {w.otherCurrency === 1 ? "is" : "are"} in another currency and not
                in the totals.
              </p>
            ) : null}
            <dl className="hidden"></dl>
            {items.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Nothing due in the next {days[tab]} days.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {items.slice(0, 5).map((i) => (
                  <li key={i.id} className="flex min-h-12 items-center justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{i.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {KIND_WORD[i.kind] ?? i.kind} · {dateLabel(i.dueOn)} ·{" "}
                        {i.inDays === 0 ? "today" : i.inDays === 1 ? "tomorrow" : `in ${i.inDays} days`}
                      </span>
                    </span>
                    <MoneyText minor={i.amountMinor} currency={i.currency} tone="plain" />
                  </li>
                ))}
              </ul>
            )}
            {items.length > 5 ? (
              <p className="pt-2 text-center text-xs text-muted-foreground">
                and {items.length - 5} more on the Bills page
              </p>
            ) : null}
          </TabsContent>
        </Tabs>
      </CardBody>
    </Card>
  );
}

const TONE = {
  good: { icon: ThumbsUp, box: "bg-success-soft text-success", word: "Good news" },
  watch: { icon: CircleAlert, box: "bg-warning-soft text-warning", word: "Worth a look" },
  info: { icon: Lightbulb, box: "bg-primary-soft text-primary-text", word: "Did you know" },
} as const;

/** Plain-language observations, each with the evidence it rests on. */
export function Insights({ home }: { home: Home }) {
  if (home.insights.length === 0) return null;
  return (
    <Card data-section="insights">
      <CardHeader title={trl("Insights")} description={trl("What stands out this month, and why we say so.")} />
      <CardBody>
        <ul className="divide-y divide-border">
          {home.insights.map((i) => {
            const t = TONE[i.tone];
            return (
              <li key={i.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                <span
                  className={cn(
                    "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full",
                    t.box,
                  )}
                >
                  <t.icon className="size-4" aria-hidden="true" />
                  <span className="sr-only">{t.word}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{i.title}</p>
                  <p className="text-sm text-muted-foreground">{i.detail}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Based on: {i.evidence}</p>
                </div>
                <Button asChild variant="ghost" size="sm" className="shrink-0 self-center">
                  <Link to={i.link} aria-label={`Open: ${i.title}`}>
                    Open <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}

const DISMISS_KEY = "financer.gettingStarted.dismissed";

/** Whether the guides card has anything to show: some guide is not finished yet and the card has not been closed. */
export function gettingStartedVisible(_home?: Home): boolean {
  try {
    if (localStorage.getItem(DISMISS_KEY) === "1") return false;
  } catch {
    /* storage unavailable: the card is simply shown */
  }
  const done = getWalk().done;
  return !WALKTHROUGHS.every((w) => done.includes(w.id));
}

/**
 * The guides, on the home screen: short walk-throughs that each take a minute or two and tick themselves when the thing is
 * really done. They replace the old setup checklist. The card goes away when every guide is done or when it is closed, and the
 * guides stay in Help, under Guides.
 */
export function GettingStarted(_props: { home?: Home }) {
  const walk = useWalk();
  const navigate = useNavigate();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const doneCount = WALKTHROUGHS.filter((w) => walk.done.includes(w.id)).length;
  if (hidden || doneCount === WALKTHROUGHS.length) return null;
  const next = WALKTHROUGHS.find((w) => !walk.done.includes(w.id));
  return (
    <Card data-section="getting-started" className="mb-4">
      <CardHeader
        title={trl("Guides")}
        description={`${doneCount} of ${WALKTHROUGHS.length} done. Each takes about a minute, and ticks itself when the thing is really done.`}
        action={
          <Button
            variant="ghost"
            size="icon"
            aria-label={trl("Hide the guides")}
            onClick={() => {
              setHidden(true);
              try {
                localStorage.setItem(DISMISS_KEY, "1");
              } catch {
                /* it just comes back next visit */
              }
            }}
          >
            <X />
          </Button>
        }
      />
      <CardBody>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {WALKTHROUGHS.map((w) => {
            const done = walk.done.includes(w.id);
            return (
              <li key={w.id}>
                <button
                  type="button"
                  className={cn(
                    "flex min-h-12 w-full cursor-pointer items-start gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent",
                    done ? "border-border text-muted-foreground" : "border-input",
                    next?.id === w.id && "border-primary",
                  )}
                  onClick={() => {
                    startGuide(w.id);
                    const first = w.steps[0]?.goTo;
                    if (first) navigate(first);
                  }}
                >
                  <span
                    className={cn(
                      "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
                      done ? "border-success bg-success-soft text-success" : "border-input",
                    )}
                  >
                    {done ? <Check className="size-3" aria-hidden="true" /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className={cn("block font-medium", done && "line-through")}>{trl(w.title)}</span>
                    <span className="block text-xs text-muted-foreground">{trl(w.promise)}</span>
                    {done ? <span className="sr-only">{trl("(done)")}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}

export function PendingBlock({ home }: { home: Home }) {
  const p = home.pending;
  if (p.count === 0) return null;
  return (
    <Card data-section="pending">
      <CardHeader
        title={trl("Pending")}
        description={trl("Money that is owed, and money you owe.")}
        action={
          <Button asChild variant="ghost" size="sm">
            <Link to="/bills?tab=pending">{trl("Open")}</Link>
          </Button>
        }
      />
      <CardBody>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-md bg-success-soft px-3 py-2">
            <dt className="text-xs text-muted-foreground">{trl("To receive")}</dt>
            <dd className="text-base font-semibold text-success">
              <MoneyText
                minor={p.receivableMinor}
                currency={home.currency}
                tone="plain"
                className="text-success"
              />
            </dd>
          </div>
          <div className="rounded-md bg-muted px-3 py-2">
            <dt className="text-xs text-muted-foreground">{trl("To pay")}</dt>
            <dd className="text-base font-semibold">
              <MoneyText minor={p.payableMinor} currency={home.currency} tone="plain" />
            </dd>
          </div>
        </dl>
        {p.overdue > 0 ? (
          <p className="mt-3 text-sm text-danger" role="status">
            {p.overdue} {p.overdue === 1 ? "item is" : "items are"} past due.
          </p>
        ) : null}
      </CardBody>
    </Card>
  );
}

/** Up to four funds being built up for known costs. Hidden when there are none. */
export function SinkingBlock({ home }: { home: Home }) {
  if (home.sinkingFunds.length === 0) return null;
  return (
    <Card data-section="sinking-funds">
      <CardHeader
        title={trl("Sinking funds")}
        description={trl("Set aside for costs you know are coming.")}
        action={
          <Button asChild variant="ghost" size="sm">
            <Link to="/plan?tab=funds">{trl("Open")}</Link>
          </Button>
        }
      />
      <CardBody>
        <ul className="space-y-4">
          {home.sinkingFunds.map((f) => (
            <li key={f.id}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium">{f.name}</span>
                <span className="tnum shrink-0 text-muted-foreground">
                  <MoneyText minor={f.savedMinor} currency={home.currency} tone="plain" /> of{" "}
                  <MoneyText minor={f.targetMinor} currency={home.currency} tone="plain" />
                </span>
              </div>
              <div
                className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label={`${f.name}: ${f.percent.toFixed(0)}% saved`}
              >
                <div
                  className="h-full rounded-full bg-brand"
                  style={{ width: `${Math.max(f.percent, 2)}%` }}
                />
              </div>
              {f.targetOn ? (
                <p className="mt-1 text-xs text-muted-foreground">Needed by {dateLabel(f.targetOn)}</p>
              ) : null}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
