import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  ExternalLink,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/form";
import { SidePanel } from "@/components/ui/side-panel";
import { Donut, DonutLegend, type DonutSlice, Trend } from "@/components/viz";
import { api } from "@/lib/api";
import { fmtCompact } from "@/lib/money";
import { errorMessage } from "@/lib/queries";
import { useDebounced } from "@/lib/use-debounced";
import { cn } from "@/lib/utils";
import { type AssetClass, CLASS_COLOUR, CLASS_INFO, CLASSES, type PlanData, usePlan } from "./PlanRoadmap";

import { trl } from "@/lib/i18n";
type Mix = Record<AssetClass, number>;

export interface Answers {
  name: string;
  onCrash: "sell" | "wait" | "buy";
  tolerableFallPct: number;
  priority: "safety" | "steady" | "growth" | "surprises";
  yearsAhead: number;
  income: "steady" | "uneven";
  emergencyMonths: number;
  savingsRatePct: number;
  avoid: ("equity" | "gold")[];
  note?: string;
}

interface TemplateView {
  id: string;
  builtIn: boolean;
  name: string;
  tagline: string;
  origin: string;
  psychology: string;
  asks: string[];
  suits: string[];
  notFor: string[];
  allocation: Mix | null;
  guardrails: { id: string; title: string; why: string }[];
  history: { summary: string; approxReturnPct: [number, number] | null; caveat: string };
  sources: { title: string; url?: string }[];
  expectedReturnPct: number | null;
  answers?: Answers;
}

interface TemplateList {
  activeId: string;
  templates: TemplateView[];
}

const KEY = ["plan-templates"] as const;

const EMPTY_ANSWERS: Answers = {
  name: "",
  onCrash: "wait",
  tolerableFallPct: 20,
  priority: "steady",
  yearsAhead: 15,
  income: "steady",
  emergencyMonths: 6,
  savingsRatePct: 20,
  avoid: [],
};

const sliceOf = (m: Mix): DonutSlice[] =>
  CLASSES.map((c) => ({ name: CLASS_INFO[c].name, value: m[c], color: CLASS_COLOUR[c] }));

/** The plan page's first view: the active way of managing money in the main area, the choices in the right-hand panel. */
export function PlanStrategy() {
  const [params, setParams] = useSearchParams();
  const list = useQuery({ queryKey: KEY, queryFn: () => api<TemplateList>("/api/plan/templates") });
  const [wizard, setWizard] = useState<{ editId: string | null; answers: Answers } | null>(null);
  const [deleting, setDeleting] = useState<TemplateView | null>(null);
  const qc = useQueryClient();

  const choose = useMutation({
    mutationFn: (id: string) => api("/api/plan/templates/active", { method: "PUT", body: { id } }),
    onSuccess: async () => {
      setParams({}, { replace: true });
      await Promise.all([
        qc.invalidateQueries({ queryKey: KEY }),
        qc.invalidateQueries({ queryKey: ["plan"] }),
      ]);
      toast.success("Your plan now follows this template");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/plan/templates/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setDeleting(null);
      setParams({}, { replace: true });
      await Promise.all([
        qc.invalidateQueries({ queryKey: KEY }),
        qc.invalidateQueries({ queryKey: ["plan"] }),
      ]);
      toast.success("Template deleted");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (list.isPending || !list.data) return <Skeleton className="h-96" />;
  const { activeId, templates } = list.data;
  const viewId = params.get("t") ?? activeId;
  const view =
    templates.find((t) => t.id === viewId) ?? templates.find((t) => t.id === activeId) ?? templates[0];
  if (!view) return null;

  return (
    <div data-section="strategy">
      <SidePanel
        title={wizard ? (wizard.editId ? "Edit your template" : "Make your own") : "Ways to manage money"}
        description={
          wizard
            ? "Answer a few questions. The page beside this shows what you would get."
            : "Pick one to read about it. Your plan follows the one marked In use."
        }
        onClose={wizard ? () => setWizard(null) : undefined}
        collapsible={!wizard}
      >
        {wizard ? (
          <Wizard
            initial={wizard.answers}
            editId={wizard.editId}
            onDone={(id) => {
              setWizard(null);
              setParams(id ? { t: id } : {}, { replace: true });
            }}
            onChange={(a) => setWizard((w) => (w ? { ...w, answers: a } : w))}
          />
        ) : (
          <TemplateChooser
            templates={templates}
            activeId={activeId}
            viewId={view.id}
            onView={(id) => setParams(id === activeId ? {} : { t: id }, { replace: true })}
            onCreate={() => setWizard({ editId: null, answers: EMPTY_ANSWERS })}
          />
        )}
      </SidePanel>

      {wizard ? (
        <WizardPreview answers={wizard.answers} />
      ) : (
        <TemplateBody
          key={view.id}
          template={view}
          inUse={view.id === activeId}
          using={choose.isPending}
          onUse={() => choose.mutate(view.id)}
          onEdit={
            view.builtIn || !view.answers
              ? undefined
              : () => setWizard({ editId: view.id, answers: view.answers as Answers })
          }
          onDelete={view.builtIn ? undefined : () => setDeleting(view)}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete "${deleting?.name ?? ""}"?`}
        description={trl("Your plan goes back to the life-stage plan if this is the one in use. Your records are not touched.")}
        confirmLabel="Delete template"
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function TemplateChooser({
  templates,
  activeId,
  viewId,
  onView,
  onCreate,
}: {
  templates: TemplateView[];
  activeId: string;
  viewId: string;
  onView: (id: string) => void;
  onCreate: () => void;
}) {
  const own = templates.filter((t) => !t.builtIn);
  const row = (t: TemplateView) => (
    <li key={t.id}>
      <button
        type="button"
        onClick={() => onView(t.id)}
        aria-current={t.id === viewId ? "true" : undefined}
        className={cn(
          "w-full cursor-pointer rounded-md border p-3 text-left transition-colors",
          t.id === viewId ? "border-primary bg-primary-soft" : "border-border hover:bg-accent",
        )}
      >
        <span className="flex items-start justify-between gap-2">
          <span className="font-medium">{t.name}</span>
          {t.id === activeId ? <Badge tone="success">{trl("In use")}</Badge> : null}
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">{t.tagline}</span>
        {t.allocation ? (
          <span className="mt-2 flex h-1.5 overflow-hidden rounded-full" aria-hidden="true">
            {CLASSES.filter((c) => (t.allocation?.[c] ?? 0) > 0).map((c) => (
              <span key={c} style={{ width: `${t.allocation?.[c]}%`, background: CLASS_COLOUR[c] }} />
            ))}
          </span>
        ) : null}
      </button>
    </li>
  );
  return (
    <div className="space-y-4">
      <ul className="space-y-2">{templates.filter((t) => t.builtIn).map(row)}</ul>
      {own.length > 0 ? (
        <div>
          <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{trl("Yours")}</h3>
          <ul className="space-y-2">{own.map(row)}</ul>
        </div>
      ) : null}
      <Button variant="secondary" className="w-full" onClick={onCreate}>
        <Plus aria-hidden="true" /> Make your own
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const YEARS = [5, 10, 20, 30] as const;

function TemplateBody({
  template: t,
  inUse,
  using,
  onUse,
  onEdit,
  onDelete,
  preview,
}: {
  template: TemplateView;
  inUse: boolean;
  using?: boolean;
  onUse?: () => void;
  onEdit?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
  /** a template that is not saved yet: no figures of the person's own to check against */
  preview?: boolean;
}) {
  const [years, setYears] = useState<(typeof YEARS)[number]>(10);
  const plan = usePlan(years * 12, undefined, inUse || preview ? undefined : t.id);
  const d = preview ? undefined : plan.data;
  const cur = d?.currency ?? "INR";
  const guards = d?.template?.guardrails ?? [];
  const metCount = guards.filter((g) => g.status === "ok").length;
  const measurable = guards.filter((g) => g.status !== "info").length;
  const target: Mix | null = t.allocation ?? d?.plan.allocation.target ?? null;
  const have: Mix | null =
    d && BigInt(d.plan.allocation.investedMinor) > 0n ? d.plan.allocation.current : null;
  const growth = d?.plan.blendedReturnPct ?? t.expectedReturnPct;

  return (
    <div className="space-y-4" aria-live="polite">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold tracking-tight">{t.name}</h2>
              {preview ? (
                <Badge tone="warning">{trl("Preview, not saved yet")}</Badge>
              ) : inUse ? (
                <Badge tone="success">{trl("In use")}</Badge>
              ) : (
                <Badge>{trl("Reading about it")}</Badge>
              )}
            </div>
            <p className="mt-1 text-base">{t.tagline}</p>
            <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{t.origin}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onEdit ? (
              <Button variant="ghost" size="sm" onClick={onEdit}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
            ) : null}
            {onDelete ? (
              <Button variant="ghost" size="sm" onClick={onDelete}>
                <Trash2 aria-hidden="true" /> Delete
              </Button>
            ) : null}
            {!inUse && !preview ? (
              <Button variant="primary" loading={using} onClick={onUse}>
                Use this template <ArrowRight aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader
            title={have ? trl("The mix it aims for, and what you hold") : trl("The mix it aims for")}
            description={
              have
                ? "Money held in accounts and holdings, apart from your emergency fund."
                : t.allocation
                  ? "Share of the money you invest, apart from your emergency fund."
                  : "It follows how far ahead you are looking: the longer, the more in growth."
            }
          />
          <CardBody>
            {target ? (
              <div
                className={cn("grid items-start gap-4", have ? "sm:grid-cols-2" : "sm:grid-cols-[11rem_1fr]")}
              >
                <div>
                  <Donut
                    slices={sliceOf(target)}
                    centreLabel="Aims for"
                    centreValue={`${Math.round(target.equity)}% shares`}
                    summary={`Target mix: ${CLASSES.filter((c) => target[c] > 0)
                      .map((c) => `${CLASS_INFO[c].name} ${target[c]}%`)
                      .join(", ")}.`}
                  />
                  {have ? <DonutLegend className="mt-3" slices={sliceOf(target)} /> : null}
                </div>
                {have ? (
                  <div>
                    <Donut
                      slices={sliceOf(have)}
                      centreLabel="You hold"
                      centreValue={`${Math.round(have.equity)}% shares`}
                      summary={`What you hold: ${CLASSES.filter((c) => have[c] > 0)
                        .map((c) => `${CLASS_INFO[c].name} ${have[c]}%`)
                        .join(", ")}.`}
                    />
                    <DonutLegend className="mt-3" slices={sliceOf(have)} />
                  </div>
                ) : (
                  <DonutLegend slices={sliceOf(target)} />
                )}
              </div>
            ) : (
              <Skeleton className="h-44" />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title={trl("What to expect")}
            action={
              <div role="radiogroup" aria-label={trl("Look ahead")} className="flex gap-1">
                {YEARS.map((y) => (
                  <button
                    key={y}
                    type="button"
                    role="radio"
                    aria-checked={y === years}
                    onClick={() => setYears(y)}
                    className={cn(
                      "min-h-8 cursor-pointer rounded-full border px-2.5 text-xs font-medium",
                      y === years
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border hover:bg-accent",
                    )}
                  >
                    {y}y
                  </button>
                ))}
              </div>
            }
          />
          <CardBody className="space-y-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="tnum text-2xl font-semibold">
                {growth === null || growth === undefined ? "–" : `${growth}%`}
                <span className="text-sm font-normal text-muted-foreground"> {trl("a year")}</span>
              </span>
              {growth ? <Trend pct={growth} suffix=" growth on your assumptions" /> : null}
            </div>
            {t.history.approxReturnPct ? (
              <p className="text-sm text-muted-foreground">
                Historically about {t.history.approxReturnPct[0]} to {t.history.approxReturnPct[1]}% a year
                for the real-world version of this.
              </p>
            ) : null}
            {d ? (
              <>
                <Projection plan={d} years={years} currency={cur} />
                <p className="text-sm">
                  In {years} years, about{" "}
                  <strong className="tnum">{fmtCompact(d.plan.atHorizon.nominalMinor, cur)}</strong> on
                  today's pace, of which you put in{" "}
                  <span className="tnum">{fmtCompact(d.plan.atHorizon.contributedMinor, cur)}</span> and
                  growth adds{" "}
                  <span className="tnum text-success-ink">
                    {fmtCompact(d.plan.atHorizon.growthMinor, cur)}
                  </span>
                  .
                </p>
              </>
            ) : preview ? null : (
              <Skeleton className="h-44" />
            )}
          </CardBody>
        </Card>
      </div>

      {preview ? (
        <Card>
          <CardHeader
            title={trl("The rules it will check")}
            description={trl("Measured against your real figures once saved.")}
          />
          <CardBody>
            <ul className="space-y-2 text-sm">
              {t.guardrails.map((g) => (
                <li key={g.id}>
                  <span className="font-medium">{g.title}.</span>{" "}
                  <span className="text-muted-foreground">{g.why}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardHeader
            title={trl("Is your money following it?")}
            description={
              measurable > 0
                ? `${metCount} of ${measurable} measures on track.`
                : "These are checked against your own accounts and transactions."
            }
          />
          <CardBody>
            {measurable > 0 ? (
              <div
                className="mb-3 h-1.5 overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label={`${metCount} of ${measurable} on track`}
              >
                <div
                  className={cn("h-full rounded-full", metCount === measurable ? "bg-success" : "bg-warning")}
                  style={{ width: `${(metCount / measurable) * 100}%` }}
                />
              </div>
            ) : null}
            {d ? (
              <ul className="divide-y divide-border">
                {guards.map((g) => (
                  <li key={g.id} className="flex items-start gap-3 py-2.5 text-sm">
                    {g.status === "ok" ? (
                      <CircleCheck
                        className="mt-0.5 size-4 shrink-0 text-success-ink"
                        aria-label={trl("On track")}
                      />
                    ) : g.status === "gap" ? (
                      <CircleAlert
                        className="mt-0.5 size-4 shrink-0 text-warning"
                        aria-label={trl("Needs attention")}
                      />
                    ) : (
                      <CircleHelp
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        aria-label={trl("Not measured yet")}
                      />
                    )}
                    <span>
                      <span className="font-medium">{g.title}.</span>{" "}
                      <span className="text-muted-foreground">{g.message}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Skeleton className="h-24" />
            )}
          </CardBody>
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title={trl("The mind-set behind it")} />
          <CardBody className="space-y-3 text-sm">
            <p>{t.psychology}</p>
            <div>
              <h3 className="font-medium">{trl("What it asks of you")}</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                {t.asks.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={trl("Who it suits")} />
          <CardBody className="space-y-3 text-sm">
            <div>
              <h3 className="font-medium text-success-ink">{trl("Best for")}</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {t.suits.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-medium text-warning">{trl("Think twice if")}</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {t.notFor.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardBody className="space-y-2 pt-5 text-sm text-muted-foreground">
          <p>{t.history.summary}</p>
          <p>{t.history.caveat}</p>
          {t.sources.length > 0 ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {t.sources.map((s) => (
                <li key={s.title}>
                  {s.url ? (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-primary-text underline underline-offset-2"
                    >
                      {s.title} <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  ) : (
                    s.title
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {d ? <p>{d.disclaimer}</p> : null}
        </CardBody>
      </Card>
    </div>
  );
}

function Projection({ plan, years, currency }: { plan: PlanData; years: number; currency: string }) {
  const rows = plan.plan.projection.map((p) => ({
    year: Math.round((p.month / 12) * 10) / 10,
    value: Number(BigInt(p.nominalMinor)) / 100,
    put:
      Number(BigInt(p.contributedMinor)) / 100 +
      Number(BigInt(plan.plan.projection[0]?.nominalMinor ?? "0")) / 100,
  }));
  return (
    <div
      role="img"
      aria-label={`Projected value over ${years} years, from ${fmtCompact(plan.plan.projection[0]?.nominalMinor ?? "0", currency)} to ${fmtCompact(plan.plan.atHorizon.nominalMinor, currency)}.`}
      className="h-44"
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="year"
            tickFormatter={(v) => `${v}y`}
            tick={{ fontSize: 12 }}
            stroke="var(--border)"
          />
          <YAxis
            width={52}
            tick={{ fontSize: 12 }}
            stroke="var(--border)"
            tickFormatter={(v) => fmtCompact(BigInt(Math.round(Number(v) * 100)), currency)}
          />
          <Tooltip
            formatter={(v: number, n: string) => [fmtCompact(BigInt(Math.round(v * 100)), currency), n]}
            labelFormatter={(l) => `After ${l} years`}
            contentStyle={{
              background: "var(--card)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              fontSize: 12,
            }}
          />
          <Area
            type="monotone"
            dataKey="put"
            name="Put in"
            stroke="var(--chart-2)"
            fill="var(--chart-2)"
            fillOpacity={0.12}
            strokeWidth={1.5}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="value"
            name="Could be worth"
            stroke="var(--chart-1)"
            fill="var(--chart-1)"
            fillOpacity={0.2}
            strokeWidth={2}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// making your own
// ---------------------------------------------------------------------------------------------------------------

function Choice<T extends string | number>({
  legend,
  help,
  value,
  options,
  onChange,
}: {
  legend: string;
  help?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div role="radiogroup" aria-label={legend} className="grid gap-1.5">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              "min-h-10 cursor-pointer rounded-md border px-3 py-1.5 text-left text-sm",
              value === o.value
                ? "border-primary bg-primary-soft text-primary-text"
                : "border-border hover:bg-accent",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      {help ? <p className="mt-1 text-xs text-muted-foreground">{help}</p> : null}
    </fieldset>
  );
}

function Wizard({
  initial,
  editId,
  onChange,
  onDone,
}: {
  initial: Answers;
  editId: string | null;
  onChange: (a: Answers) => void;
  onDone: (id: string | null) => void;
}) {
  const [a, setA] = useState<Answers>(initial);
  const qc = useQueryClient();
  const set = (patch: Partial<Answers>) => {
    const next = { ...a, ...patch };
    setA(next);
    onChange(next);
  };
  const num = (v: string, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : fallback;
  };
  const save = useMutation({
    mutationFn: () =>
      editId
        ? api<{ template: { id: string } }>(`/api/plan/templates/${editId}`, { method: "PUT", body: a })
        : api<{ template: { id: string } }>("/api/plan/templates", {
            method: "POST",
            body: { ...a, activate: true },
          }),
    onSuccess: async (r) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: KEY }),
        qc.invalidateQueries({ queryKey: ["plan"] }),
      ]);
      toast.success(editId ? "Template updated" : "Template created and in use");
      onDone(null);
      void r;
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid = a.name.trim().length > 0;
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save.mutate();
      }}
    >
      <Field label={trl("Name it")} required>
        {(f) => (
          <Input
            {...f}
            value={a.name}
            maxLength={60}
            placeholder={trl("For example: Slow and steady")}
            onChange={(e) => set({ name: e.target.value })}
          />
        )}
      </Field>
      <Choice
        legend="Markets fall by a quarter in a month. What would you really do?"
        value={a.onCrash}
        onChange={(v) => set({ onCrash: v })}
        options={[
          { value: "sell", label: "Get out before it gets worse" },
          { value: "wait", label: "Sit tight and wait" },
          { value: "buy", label: "See a chance and buy more" },
        ]}
      />
      <Choice
        legend="The biggest fall in your invested money you could sit through"
        help="Shares have fallen by half in bad years. This sets how much of your money goes into them."
        value={a.tolerableFallPct}
        onChange={(v) => set({ tolerableFallPct: v })}
        options={[10, 20, 30, 40, 50].map((n) => ({ value: n, label: `About ${n}%` }))}
      />
      <Choice
        legend="What matters most?"
        value={a.priority}
        onChange={(v) => set({ priority: v })}
        options={[
          { value: "safety", label: "Not losing what I have" },
          { value: "steady", label: "Steady progress without drama" },
          { value: "growth", label: "Growing as much as I can" },
          { value: "surprises", label: "Being protected from surprises" },
        ]}
      />
      <Field
        label={trl("When will you start needing this money?")}
        help="In years. Money needed soon is never put at risk."
      >
        {(f) => (
          <Input
            {...f}
            inputMode="numeric"
            value={String(a.yearsAhead)}
            onChange={(e) =>
              set({ yearsAhead: Math.min(60, Math.max(1, num(e.target.value, a.yearsAhead))) })
            }
          />
        )}
      </Field>
      <Choice
        legend="Your income"
        value={a.income}
        onChange={(v) => set({ income: v })}
        options={[
          { value: "steady", label: "Steady: a salary or similar" },
          { value: "uneven", label: "Uneven: business, freelance, commission" },
        ]}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field label={trl("Emergency fund (months)")}>
          {(f) => (
            <Input
              {...f}
              inputMode="numeric"
              value={String(a.emergencyMonths)}
              onChange={(e) =>
                set({ emergencyMonths: Math.min(24, Math.max(3, num(e.target.value, a.emergencyMonths))) })
              }
            />
          )}
        </Field>
        <Field label={trl("Save (% of income)")}>
          {(f) => (
            <Input
              {...f}
              inputMode="numeric"
              value={String(a.savingsRatePct)}
              onChange={(e) =>
                set({ savingsRatePct: Math.min(70, Math.max(5, num(e.target.value, a.savingsRatePct))) })
              }
            />
          )}
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{trl("Anything you would never hold?")}</legend>
        {(
          [
            ["equity", "Shares and equity funds"],
            ["gold", "Gold"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex min-h-10 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={a.avoid.includes(k)}
              onChange={(e) =>
                set({ avoid: e.target.checked ? [...a.avoid, k] : a.avoid.filter((x) => x !== k) })
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Field label={trl("In your own words (optional)")} help="Shown on your template, so you remember why.">
        {(f) => (
          <Textarea
            {...f}
            maxLength={400}
            value={a.note ?? ""}
            onChange={(e) => set({ note: e.target.value })}
          />
        )}
      </Field>
      <div className="flex gap-2 border-t border-border pt-4">
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!valid}>
          {editId ? "Save changes" : "Create and use"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          {trl("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function WizardPreview({ answers }: { answers: Answers }) {
  const wanted = useDebounced(answers, 300);
  const valid = wanted.name.trim().length > 0;
  const q = useQuery({
    queryKey: ["plan-template-preview", JSON.stringify(wanted)],
    enabled: valid,
    queryFn: () =>
      api<{ template: TemplateView }>("/api/plan/templates/preview", { method: "POST", body: wanted }),
    placeholderData: (prev) => prev,
  });
  if (!valid)
    return (
      <Card className="p-8 text-center text-sm text-muted-foreground">
        {trl("Give your template a name and the page fills in as you answer.")}
      </Card>
    );
  if (!q.data) return <Skeleton className="h-96" />;
  return <TemplateBody template={q.data.template} inUse={false} preview />;
}
