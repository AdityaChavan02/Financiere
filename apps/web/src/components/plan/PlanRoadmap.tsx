import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  Info,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Target,
} from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { POT_STATE, type PotView } from "@/components/goals/GoalPots";
import { MoneyText } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { fmt, fmtCompact } from "@/lib/money";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
export type AssetClass = "cash" | "debt" | "gold" | "silver" | "equity" | "property";
export const CLASSES: AssetClass[] = ["cash", "debt", "gold", "silver", "equity", "property"];
type Profile = "conservative" | "balanced" | "growth";

export interface Assumptions {
  inflationPct: number;
  incomeGrowthPct: number;
  returns: Record<AssetClass, number>;
  withdrawalRatePct: number;
  emergencyMonths: number;
  termCoverMultiple: number;
  healthCoverMonths: number;
  riskProfile: Profile;
  rangePct: number;
  taxOnGrowthPct: number;
}
export interface PlanData {
  currency: string;
  horizons: { id: string; months: number; label: string }[];
  basedOn: {
    months: number;
    monthsLabel: string;
    dependants: number;
    propertyAccountsExcluded: boolean;
    /** real estate already owned, kept outside the pool the plan grows */
    realEstateMinor?: string;
    rateAsOf?: string | null;
  };
  assumptions: Assumptions;
  defaults: Assumptions;
  disclaimer: string;
  template?: {
    id: string;
    inUse: boolean;
    name: string;
    builtIn: boolean;
    fixedMix: boolean;
    expectedReturnPct: number | null;
    guardrails: {
      id: string;
      title: string;
      status: "ok" | "gap" | "info";
      have: string | null;
      want: string;
      message: string;
    }[];
  };
  plan: {
    horizonMonths: number;
    horizonLabel: string;
    today: {
      monthlyIncomeMinor: string;
      monthlyExpenseMinor: string;
      monthlySurplusMinor: string;
      savingsRatePct: number | null;
      liquidMinor: string;
      emergencyTargetMinor: string;
      emergencyGapMinor: string;
      emergencyMonthsHave: number | null;
      liabilitiesMinor: string;
      debtServiceRatioPct: number | null;
    };
    allocation: {
      profile: Profile;
      target: Record<AssetClass, number>;
      current: Record<AssetClass, number>;
      deltaMinor: Record<AssetClass, string>;
      investedMinor: string;
    };
    blendedReturnPct: number;
    heldMix: {
      returnPct: number;
      rangePct: number;
      lowMinor: string;
      midMinor: string;
      highMinor: string;
      taxOnGrowthPct: number;
      afterTaxMidMinor: string | null;
    } | null;
    atHorizon: { nominalMinor: string; realMinor: string; contributedMinor: string; growthMinor: string };
    independence: {
      annualExpenseTodayMinor: string;
      numberTodayMinor: string;
      numberAtHorizonMinor: string;
      progressPct: number;
      yearsAtCurrentPace: number | null;
      monthlyNeededMinor: string;
      extraNeededMinor: string;
    };
    dueInHorizon: { dueMinor: string; canSaveMinor: string; gapMinor: string };
    projection: {
      month: number;
      nominalMinor: string;
      realMinor: string;
      contributedMinor: string;
      independenceNumberMinor: string;
    }[];
    protection: {
      id: string;
      title: string;
      status: "ok" | "gap" | "info";
      haveMinor: string | null;
      needMinor: string | null;
      detail: string;
    }[];
    steps: { id: string; title: string; why: string; monthlyMinor: string | null; link: string }[];
  };
}

export const CLASS_INFO: Record<AssetClass, { name: string; what: string }> = {
  cash: {
    name: "Cash and liquid savings",
    what: "For emergencies and money needed within a year: bank balances, short deposits.",
  },
  debt: {
    name: "Debt and fixed income",
    what: "Steadier, lower growth: deposits, bonds, PPF, EPF and the debt side of NPS.",
  },
  gold: {
    name: "Gold",
    what: "A hedge when prices rise or markets fall: coins, sovereign bonds or digital gold.",
  },
  silver: { name: "Silver", what: "A smaller, more volatile hedge that also follows industrial demand." },
  equity: {
    name: "Shares and equity funds",
    what: "The highest long-run growth, with swings along the way. It needs years, not months.",
  },
  property: {
    name: "Property for investment",
    what: "Large, hard to sell quickly. Counts here only when bought to hold, not the home you live in.",
  },
};

export const CLASS_COLOUR: Record<AssetClass, string> = {
  cash: "var(--chart-6)",
  debt: "var(--chart-2)",
  gold: "var(--chart-3)",
  silver: "var(--muted-foreground)",
  equity: "var(--chart-1)",
  property: "var(--chart-5)",
};

export function usePlan(months: number, tryAssumptions?: Assumptions, templateId?: string) {
  return useQuery({
    queryKey: [
      "plan",
      months,
      tryAssumptions ? JSON.stringify(tryAssumptions) : "saved",
      templateId ?? "active",
    ],
    queryFn: () =>
      api<PlanData>("/api/plan", {
        query: {
          months,
          assumptions: tryAssumptions ? JSON.stringify(tryAssumptions) : undefined,
          template: templateId,
        },
      }),
    staleTime: 30_000,
  });
}

function spanLabel(months: number): string {
  if (months < 12) return `${months} month${months === 1 ? "" : "s"}`;
  const y = months / 12;
  return Number.isInteger(y) ? `${y} year${y === 1 ? "" : "s"}` : `${months} months`;
}

/** The long view: where the household is headed, what would be enough, what protects the family, what to do next. */
export function PlanRoadmap() {
  const [params, setParams] = useSearchParams();
  const raw = Number(params.get("span"));
  const months = Number.isInteger(raw) && raw >= 1 && raw <= 900 ? raw : 120;
  const [custom, setCustom] = useState("");
  const [editing, setEditing] = useState(false);
  const q = usePlan(months);
  const pots = useQuery({ queryKey: ["pots"], queryFn: () => api<{ pots: PotView[] }>("/api/pots") });
  const d = q.data;

  const setSpan = (m: number) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set("tab", "roadmap");
        n.set("span", String(m));
        return n;
      },
      { replace: true },
    );

  if (q.isPending || !d) return <Skeleton className="h-96" />;
  const p = d.plan;
  const cur = d.currency;
  const needsEffort = (pots.data?.pots ?? [])
    .filter((x) => x.state === "behind" || x.state === "overdue")
    .slice(0, 4);
  const hasData = BigInt(p.today.monthlyIncomeMinor) > 0n || BigInt(p.today.monthlyExpenseMinor) > 0n;

  return (
    <div className="space-y-5" data-section="roadmap">
      {d.template ? (
        <p className="text-sm text-muted-foreground">
          Following <strong className="text-foreground">{d.template.name}</strong>
          {d.template.fixedMix ? ", which sets the mix below" : ""}.{" "}
          <Link className="text-primary-text underline underline-offset-2" to="/plan">
            {trl("Change the strategy")}
          </Link>
        </p>
      ) : null}

      {/* the span */}
      <section aria-label={trl("How far ahead to look")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold tracking-tight">{trl("Look ahead")}</h2>
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            <SlidersHorizontal aria-hidden="true" /> Change the assumptions
          </Button>
        </div>
        <div role="radiogroup" aria-label={trl("Time span")} className="mt-2 flex flex-wrap gap-1.5">
          {d.horizons.map((h) => (
            <button
              key={h.id}
              type="button"
              role="radio"
              aria-checked={h.months === months}
              onClick={() => setSpan(h.months)}
              className={cn(
                "min-h-9 cursor-pointer rounded-full border px-3.5 text-sm font-medium transition-colors",
                h.months === months
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border hover:bg-accent",
              )}
            >
              {h.label}
            </button>
          ))}
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const y = Number(custom);
              if (Number.isFinite(y) && y > 0 && y <= 75) {
                setSpan(Math.round(y * 12));
                setCustom("");
              }
            }}
          >
            <label className="sr-only" htmlFor="custom-span">
              {trl("Custom span in years")}
            </label>
            <Input
              id="custom-span"
              inputMode="decimal"
              placeholder={trl("Years")}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              className="h-9 w-24 min-h-9 rounded-full"
            />
            <Button type="submit" size="sm" variant="secondary" disabled={!custom.trim()}>
              {trl("Custom")}
            </Button>
          </form>
        </div>
        {!d.horizons.some((h) => h.months === months) ? (
          <p className="mt-2 text-sm text-muted-foreground">Showing a custom span of {spanLabel(months)}.</p>
        ) : null}
      </section>

      {!hasData ? (
        <Card>
          <CardBody>
            <p className="text-sm">
              {trl("The plan is built from what comes in and goes out. Add a few transactions, or import a statement, and this page fills in.")}
            </p>
            <div className="mt-3 flex gap-2">
              <Button asChild variant="primary" size="sm">
                <Link to="/import">{trl("Import a statement")}</Link>
              </Button>
              <Button asChild variant="secondary" size="sm">
                <Link to="/transactions?new=1">{trl("Add a transaction")}</Link>
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {/* the answer */}
      <section
        aria-label={`Where this could take you in ${p.horizonLabel}`}
        className="grid gap-3 md:grid-cols-3"
      >
        <Card className="p-5 md:col-span-1">
          <p className="text-sm text-muted-foreground">In {p.horizonLabel}, invested savings could be</p>
          <p className="tnum mt-1 text-3xl font-semibold tracking-tight">
            <MoneyText
              minor={p.atHorizon.nominalMinor}
              currency={cur}
              tone="plain"
              className="font-semibold"
            />
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            That is <MoneyText minor={p.atHorizon.realMinor} currency={cur} tone="plain" /> in today's money.
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-sm text-muted-foreground">{trl("Of that, you put in")}</p>
          <p className="tnum mt-1 text-2xl font-semibold">
            <MoneyText
              minor={p.atHorizon.contributedMinor}
              currency={cur}
              tone="plain"
              className="font-semibold"
            />
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            and growth adds <MoneyText minor={p.atHorizon.growthMinor} currency={cur} tone="plain" />, at
            about {p.blendedReturnPct}% a year for the mix below.
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-sm text-muted-foreground">{trl("You keep each month")}</p>
          <p className="tnum mt-1 text-2xl font-semibold">
            <MoneyText
              minor={p.today.monthlySurplusMinor}
              currency={cur}
              tone="plain"
              className="font-semibold"
            />
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {p.today.savingsRatePct === null
              ? "Add income to see your saving rate."
              : `${p.today.savingsRatePct}% of income, from ${d.basedOn.monthsLabel}.`}
          </p>
        </Card>
      </section>

      {p.heldMix ? (
        <Card className="p-5">
          <h3 className="text-sm font-semibold">{trl("If you change nothing")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {trl("Your savings left in the mix you hold today grow at about {rate}% a year. In {horizon} that is between {low} and {high}, most likely about {mid}.", {
              rate: p.heldMix.returnPct,
              horizon: p.horizonLabel,
              low: fmtCompact(p.heldMix.lowMinor, cur),
              high: fmtCompact(p.heldMix.highMinor, cur),
              mid: fmtCompact(p.heldMix.midMinor, cur),
            })}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {trl("The range is {range} points a year either side of that growth. It is a range, not a promise.", { range: p.heldMix.rangePct })}
          </p>
          {p.heldMix.afterTaxMidMinor ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {trl("After the {tax}% tax on growth you set, the middle figure is about {value}.", {
                tax: p.heldMix.taxOnGrowthPct,
                value: fmtCompact(p.heldMix.afterTaxMidMinor, cur),
              })}
            </p>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              {trl("These figures are before tax. Set your own tax estimate under the assumptions to see them after tax.")}
            </p>
          )}
        </Card>
      ) : null}

      {BigInt(p.dueInHorizon.dueMinor) > 0n ? (
        <Card
          className={cn(
            "border-l-4",
            BigInt(p.dueInHorizon.gapMinor) > 0n ? "border-l-warning" : "border-l-success",
          )}
        >
          <CardBody>
            <h3 className="text-sm font-semibold">{trl("Already due inside this period")}</h3>
            <p className="mt-1 text-sm">
              <MoneyText minor={p.dueInHorizon.dueMinor} currency={cur} tone="plain" /> falls due from your{" "}
              {`pots and funds`}. At your current surplus you could set aside{" "}
              <MoneyText minor={p.dueInHorizon.canSaveMinor} currency={cur} tone="plain" />
              {BigInt(p.dueInHorizon.gapMinor) > 0n ? (
                <>
                  , which leaves{" "}
                  <MoneyText
                    minor={p.dueInHorizon.gapMinor}
                    currency={cur}
                    tone="plain"
                    className="font-semibold"
                  />{" "}
                  to find.
                </>
              ) : (
                ", enough to cover it."
              )}
            </p>
          </CardBody>
        </Card>
      ) : null}

      {/* independence */}
      <Card data-section="independence">
        <CardHeader
          title={trl("Financial independence")}
          description={trl("The size of pot that could pay for your household's spending without you working, at the withdrawal rate you chose.")}
        />
        <CardBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label={trl("Needed today")} value={p.independence.numberTodayMinor} cur={cur} />
            <Stat
              label={`Needed in ${p.horizonLabel}`}
              value={p.independence.numberAtHorizonMinor}
              cur={cur}
              hint="Spending grows with inflation"
            />
            <div>
              <p className="text-xs text-muted-foreground">{trl("At your current pace")}</p>
              <p className="mt-0.5 text-lg font-semibold">
                {p.independence.yearsAtCurrentPace === null
                  ? "More than 75 years"
                  : p.independence.yearsAtCurrentPace === 0
                    ? "You are there"
                    : `${p.independence.yearsAtCurrentPace} years`}
              </p>
            </div>
          </div>
          <div>
            <div className="mb-1.5 flex items-baseline justify-between text-sm">
              <span>Progress by {p.horizonLabel}</span>
              <span className="tnum font-medium">{Math.min(100, p.independence.progressPct)}%</span>
            </div>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={`${Math.min(100, p.independence.progressPct)}% of the independence number is reached by then`}
            >
              <div
                className={cn(
                  "h-full rounded-full",
                  p.independence.progressPct >= 100 ? "bg-success" : "bg-brand",
                )}
                style={{ width: `${Math.min(100, Math.max(1, p.independence.progressPct))}%` }}
              />
            </div>
          </div>
          {BigInt(p.independence.numberTodayMinor) > 0n ? (
            <p className="text-sm">
              To be independent exactly {p.horizonLabel} from now, save about{" "}
              <MoneyText
                minor={p.independence.monthlyNeededMinor}
                currency={cur}
                tone="plain"
                className="font-semibold"
              />{" "}
              a month, raising it each year with your income.
              {BigInt(p.independence.extraNeededMinor) > 0n ? (
                <>
                  {" "}
                  That is <MoneyText minor={p.independence.extraNeededMinor} currency={cur} tone="plain" />{" "}
                  more than you keep now.
                </>
              ) : (
                " You are already saving at least that."
              )}
            </p>
          ) : null}
          <ProjectionChart points={p.projection} currency={cur} horizonLabel={p.horizonLabel} />
        </CardBody>
      </Card>

      {/* family protection */}
      <Card data-section="protection">
        <CardHeader
          title={trl("Protecting the people who depend on you")}
          description={trl("Wealth is only safe if one bad year cannot undo it, and it reaches the right people.")}
          action={<ShieldCheck className="size-5 text-muted-foreground" aria-hidden="true" />}
        />
        <CardBody>
          <ul className="divide-y divide-border">
            {p.protection.map((c) => (
              <li key={c.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                <span
                  className={cn(
                    "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
                    c.status === "ok"
                      ? "bg-success-soft text-success"
                      : c.status === "gap"
                        ? "bg-warning-soft text-warning"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {c.status === "ok" ? (
                    <CircleCheck className="size-4" aria-hidden="true" />
                  ) : c.status === "gap" ? (
                    <CircleAlert className="size-4" aria-hidden="true" />
                  ) : (
                    <Info className="size-4" aria-hidden="true" />
                  )}
                  <span className="sr-only">
                    {c.status === "ok"
                      ? "In place"
                      : c.status === "gap"
                        ? "Needs attention"
                        : "For information"}
                  </span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{c.title}</p>
                  <p className="text-sm text-muted-foreground">{c.detail}</p>
                  {c.haveMinor !== null && c.needMinor !== null ? (
                    <p className="tnum mt-0.5 text-xs text-muted-foreground">
                      You have <MoneyText minor={c.haveMinor} currency={cur} tone="plain" />; the plan wants{" "}
                      <MoneyText minor={c.needMinor} currency={cur} tone="plain" />.
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {d.basedOn.dependants > 0 ? (
            <p className="mt-3 text-xs text-muted-foreground">
              {d.basedOn.dependants} {d.basedOn.dependants === 1 ? "person is" : "people are"} recorded in
              Family.
            </p>
          ) : null}
        </CardBody>
      </Card>

      {/* the mix */}
      <Card data-section="allocation">
        <CardHeader
          title={`A model mix for ${p.horizonLabel}`}
          description={trl("Longer spans can hold more that grows and swings; shorter ones need to be there when you need them.")}
        />
        <CardBody className="space-y-4">
          <div className="space-y-2">
            <MixBar title={trl("Model")} values={p.allocation.target} />
            <MixBar title={trl("You hold")} values={p.allocation.current} muted />
          </div>
          {d.basedOn.realEstateMinor && BigInt(d.basedOn.realEstateMinor) > 0n ? (
            <p
              className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground"
              data-note="real-estate"
            >
              You also own property worth about{" "}
              <MoneyText minor={d.basedOn.realEstateMinor} currency={cur} tone="plain" />. It is counted in
              your net worth but kept out of this mix, because a home you live in does not pay your bills. So
              the model above does not suggest buying more.
            </p>
          ) : null}
          <ul className="grid gap-3 sm:grid-cols-2" aria-label={trl("Asset classes")}>
            {CLASSES.filter((c) => p.allocation.target[c] > 0 || p.allocation.current[c] > 0).map((c) => {
              const delta = BigInt(p.allocation.deltaMinor[c]);
              return (
                <li key={c} className="rounded-md border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <span
                        className="size-2.5 rounded-full"
                        style={{ background: CLASS_COLOUR[c] }}
                        aria-hidden="true"
                      />
                      {CLASS_INFO[c].name}
                    </p>
                    <span className="tnum text-sm">
                      {p.allocation.current[c]}%{" "}
                      <span className="text-muted-foreground">of {p.allocation.target[c]}%</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{CLASS_INFO[c].what}</p>
                  {BigInt(p.allocation.investedMinor) > 0n && delta !== 0n ? (
                    <p className="mt-1.5 text-xs">
                      {delta > 0n ? "To reach the model, add about " : "Above the model by about "}
                      <MoneyText minor={delta > 0n ? delta : -delta} currency={cur} tone="plain" />.
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">
            {trl("Your home is not counted as an investment. Holdings come from Investments and Holdings; classes are approximate (an investment account is read as shares and funds).")}
          </p>
        </CardBody>
      </Card>

      {/* next steps */}
      <Card data-section="next-steps">
        <CardHeader
          title={trl("What to do next, in order")}
          description={trl("The heaviest first. Each opens the place to act.")}
        />
        <CardBody>
          {p.steps.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              {trl("Nothing urgent. Keep saving, and check back as your numbers change.")}
            </p>
          ) : (
            <ol className="space-y-3">
              {p.steps.map((s, i) => (
                <li key={s.id} className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-text">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{s.title}</p>
                    <p className="text-sm text-muted-foreground">{s.why}</p>
                    {s.monthlyMinor ? (
                      <p className="mt-0.5 text-sm">
                        About{" "}
                        <MoneyText
                          minor={s.monthlyMinor}
                          currency={cur}
                          tone="plain"
                          className="font-semibold"
                        />{" "}
                        a month.
                      </p>
                    ) : null}
                  </div>
                  <Button asChild variant="ghost" size="sm" className="shrink-0">
                    <Link to={s.link} aria-label={`Open: ${s.title}`}>
                      Open <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </CardBody>
      </Card>

      {/* where goals need more effort */}
      {needsEffort.length > 0 ? (
        <Card data-section="needs-effort">
          <CardHeader
            title={trl("Where your goals need more effort")}
            description={trl("Smaller targets that are behind, most effort first.")}
            action={
              <Button asChild variant="ghost" size="sm">
                <Link to="/plan?tab=goals">{trl("All goals")}</Link>
              </Button>
            }
          />
          <CardBody>
            <ul className="divide-y divide-border">
              {needsEffort.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{x.name}</span>
                    <span className="block text-xs text-muted-foreground">{x.goalName}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge tone={POT_STATE[x.state].tone}>{POT_STATE[x.state].text}</Badge>
                    <span className="tnum text-sm">
                      +<MoneyText minor={x.extraPerMonthMinor} currency={x.currency} tone="plain" /> a month
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Target className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        {d.disclaimer}
      </p>

      <AssumptionsDialog open={editing} onOpenChange={setEditing} data={d} months={months} />
    </div>
  );
}

function Stat({ label, value, cur, hint }: { label: string; value: string; cur: string; hint?: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="tnum mt-0.5 text-lg font-semibold">
        <MoneyText minor={value} currency={cur} tone="plain" className="font-semibold" />
      </p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function MixBar({
  title,
  values,
  muted,
}: {
  title: string;
  values: Record<AssetClass, number>;
  muted?: boolean;
}) {
  const total = CLASSES.reduce((s, c) => s + values[c], 0);
  const summary = CLASSES.filter((c) => values[c] > 0)
    .map((c) => `${CLASS_INFO[c].name} ${values[c]}%`)
    .join(", ");
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-3">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      {total === 0 ? (
        <span className="text-xs text-muted-foreground">{trl("Nothing invested yet.")}</span>
      ) : (
        <div
          className={cn("flex h-5 overflow-hidden rounded-md", muted && "opacity-90")}
          role="img"
          aria-label={`${title}: ${summary}`}
        >
          {CLASSES.filter((c) => values[c] > 0).map((c) => (
            <div
              key={c}
              style={{ width: `${(values[c] / total) * 100}%`, background: CLASS_COLOUR[c] }}
              title={`${CLASS_INFO[c].name} ${values[c]}%`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ProjectionChart({
  points,
  currency,
  horizonLabel,
}: {
  points: PlanData["plan"]["projection"];
  currency: string;
  horizonLabel: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const rows = points.map((p) => ({
    month: p.month,
    label: p.month === 0 ? "Now" : p.month % 12 === 0 ? `${p.month / 12}y` : `${p.month}m`,
    Projected: Number(BigInt(p.nominalMinor)) / 100,
    "In today's money": Number(BigInt(p.realMinor)) / 100,
    "Independence number": Number(BigInt(p.independenceNumberMinor)) / 100,
  }));
  const last = points[points.length - 1];
  const summary = last
    ? `Projected savings over ${horizonLabel}: ${fmt(last.nominalMinor, currency)} at the end, against an independence number of ${fmt(last.independenceNumberMinor, currency)}.`
    : "No projection yet.";
  const money = (v: number) => fmt(BigInt(Math.round(v * 100)), currency);
  return (
    <div>
      <div className="mb-2 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? "Show chart" : "Show as table"}
        </Button>
      </div>
      {asTable ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{summary}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {trl("When")}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {trl("Projected")}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {trl("In today's money")}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  {trl("Independence number")}
                </th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.month} className="border-b border-border/60">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                    {p.month === 0 ? "Now" : `${(p.month / 12).toFixed(p.month % 12 === 0 ? 0 : 1)} years`}
                  </th>
                  <td className="tnum py-1.5 pr-3 text-right">{fmt(p.nominalMinor, currency)}</td>
                  <td className="tnum py-1.5 pr-3 text-right">{fmt(p.realMinor, currency)}</td>
                  <td className="tnum py-1.5 text-right">{fmt(p.independenceNumberMinor, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div role="img" aria-label={summary} className="h-64 w-full">
          <div aria-hidden="true" className="size-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="month"
                  interval={0}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  tickFormatter={(m: number) =>
                    m === 0
                      ? "Now"
                      : m % 12 === 0 && (m / 12) % Math.max(1, Math.round(m / 12 / 8)) === 0
                        ? `${m / 12}y`
                        : m < 12
                          ? `${m}m`
                          : ""
                  }
                />
                <YAxis
                  width={64}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  tickFormatter={(v: number) => fmtCompact(BigInt(Math.round(v * 100)), currency)}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    color: "var(--foreground)",
                  }}
                  formatter={(v: number) => money(v)}
                />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 13, color: "var(--muted-foreground)" }} />
                <Area
                  type="monotone"
                  dataKey="Projected"
                  stroke="var(--chart-1)"
                  fill="var(--chart-1)"
                  fillOpacity={0.15}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="In today's money"
                  stroke="var(--chart-2)"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="Independence number"
                  stroke="var(--chart-3)"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ assumptions
function AssumptionsDialog({
  open,
  onOpenChange,
  data,
  months,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data: PlanData;
  months: number;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Assumptions>(data.assumptions);
  const [seen, setSeen] = useState(open);
  if (open && !seen) {
    setSeen(true);
    setDraft(data.assumptions);
  }
  if (!open && seen) setSeen(false);
  const save = useMutation({
    mutationFn: (v: Assumptions) =>
      api("/api/preferences/plan.assumptions", { method: "PUT", body: { value: v } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["plan"] });
      onOpenChange(false);
    },
  });
  const reset = useMutation({
    mutationFn: () => api("/api/preferences/plan.assumptions", { method: "DELETE" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["plan"] });
      onOpenChange(false);
    },
  });
  const num = (v: string, fallback: number) =>
    v.trim() === "" || Number.isNaN(Number(v)) ? fallback : Number(v);
  const field = (label: string, value: number, set: (n: number) => void, help?: string, suffix = "%") => (
    <Field label={label} help={help} key={label}>
      {(p) => (
        <div className="flex items-center gap-2">
          <Input
            {...p}
            inputMode="decimal"
            value={String(value)}
            onChange={(e) => set(num(e.target.value, value))}
            className="w-28"
          />
          <span className="text-sm text-muted-foreground">{suffix}</span>
        </div>
      )}
    </Field>
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={trl("Assumptions behind the plan")}
        description={`Every number here is an estimate you control. Defaults are cautious, round and written down so you can judge them. Span: ${spanLabel(months)}.`}
        side="right"
      >
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{trl("How you like to invest")}</legend>
            <div role="radiogroup" aria-label={trl("Risk profile")} className="grid grid-cols-3 gap-2">
              {(["conservative", "balanced", "growth"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={draft.riskProfile === r}
                  onClick={() => setDraft({ ...draft, riskProfile: r })}
                  className={cn(
                    "min-h-10 cursor-pointer rounded-md border px-2 text-sm font-medium capitalize",
                    draft.riskProfile === r
                      ? "border-primary bg-primary-soft text-primary-text"
                      : "border-border hover:bg-accent",
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {trl("Conservative holds less in shares than balanced; growth holds more. It changes the model mix only, and not when a strategy template has set its own mix.")}
            </p>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            {field("Price rise (inflation) a year", draft.inflationPct, (n) =>
              setDraft({ ...draft, inflationPct: n }),
            )}
            {field(
              "Saving grows each year by",
              draft.incomeGrowthPct,
              (n) => setDraft({ ...draft, incomeGrowthPct: n }),
              "Usually how fast your income grows.",
            )}
            {field(
              "Spend from the pot each year",
              draft.withdrawalRatePct,
              (n) => setDraft({ ...draft, withdrawalRatePct: n }),
              "Lower is safer. 3 to 4% is common.",
            )}
            {field(
              "Range around the projection",
              draft.rangePct,
              (n) => setDraft({ ...draft, rangePct: n }),
              "Points a year either side of the expected growth.",
              "points",
            )}
            {field(
              "Tax on growth (your estimate)",
              draft.taxOnGrowthPct,
              (n) => setDraft({ ...draft, taxOnGrowthPct: n }),
              "Leave at 0 to see everything before tax. Ask an adviser for the right figure.",
              "%",
            )}
            {field(
              "Emergency fund",
              draft.emergencyMonths,
              (n) => setDraft({ ...draft, emergencyMonths: n }),
              "Months of spending kept in cash.",
              "months",
            )}
            {field(
              "Life cover wanted",
              draft.termCoverMultiple,
              (n) => setDraft({ ...draft, termCoverMultiple: n }),
              "As a multiple of a year's income.",
              "x income",
            )}
            {field(
              "Health cover wanted",
              draft.healthCoverMonths,
              (n) => setDraft({ ...draft, healthCoverMonths: n }),
              "In months of household spending.",
              "months",
            )}
          </div>

          <fieldset>
            <legend className="mb-1 text-sm font-medium">{trl("Expected growth a year, by kind of holding")}</legend>
            <p className="mb-2 text-xs text-muted-foreground">
              {trl("Long-run averages, before tax. Real years vary, and shares can fall for long stretches.")}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {CLASSES.map((c) =>
                field(CLASS_INFO[c].name, draft.returns[c], (n) =>
                  setDraft({ ...draft, returns: { ...draft.returns, [c]: n } }),
                ),
              )}
            </div>
          </fieldset>

          <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-4">
            <Button variant="ghost" loading={reset.isPending} onClick={() => reset.mutate()}>
              <RotateCcw aria-hidden="true" /> Back to the defaults
            </Button>
            <span className="flex gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Cancel")}</Button>
              </DialogClose>
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(draft)}>
                {trl("Save and recalculate")}
              </Button>
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
