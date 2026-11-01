import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { errorMessage, invalidateMoney, qk, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
type Values = Record<string, string | number | boolean | number[] | string[]>;
interface Payload {
  settings: Values;
  defaults: Values;
  changed: string[];
}

type FieldSpec =
  | { key: string; label: string; help: string; kind: "number"; min: number; max: number; unit?: string }
  | { key: string; label: string; help: string; kind: "boolean" }
  | { key: string; label: string; help: string; kind: "text"; list?: string[] }
  | { key: string; label: string; help: string; kind: "month" }
  | { key: string; label: string; help: string; kind: "multi"; options: { value: string; label: string }[] }
  | { key: string; label: string; help: string; kind: "rates" };

const GROUPS: { title: string; description: string; fields: FieldSpec[] }[] = [
  {
    title: "Dates and formats",
    description: "What counts as today and this month, and how numbers and dates are written.",
    fields: [
      {
        key: "timezone",
        label: "Time zone",
        help: "Decides what today and this month mean, for bills, budgets and reports.",
        kind: "text",
      },
      {
        key: "locale",
        label: "Number and date style",
        help: "For example en-IN (1,00,000), en-US (100,000) or en-GB. Empty follows your currency.",
        kind: "text",
        list: ["en-IN", "en-US", "en-GB", "en-AU", "en-CA", "en-SG", "en-AE", "en-IE"],
      },
      {
        key: "fiscalYearStartMonth",
        label: "Financial year starts in",
        help: "Used for yearly reports and tax-year views. April in India.",
        kind: "month",
      },
    ],
  },
  {
    title: "Alerts",
    description: "How far ahead and back the alert list looks.",
    fields: [
      {
        key: "alertLookaheadDays",
        label: "Look ahead",
        help: "For documents, goals, policies, deposits and family dates.",
        kind: "number",
        min: 1,
        max: 365,
        unit: "days",
      },
      {
        key: "alertShortLookaheadDays",
        label: "Look ahead for trials and money owed",
        help: "Free trials ending and amounts falling due.",
        kind: "number",
        min: 1,
        max: 90,
        unit: "days",
      },
      {
        key: "alertPastDays",
        label: "Keep after the date",
        help: "How long an alert stays once its date has passed.",
        kind: "number",
        min: 0,
        max: 90,
        unit: "days",
      },
      {
        key: "alertSoonDays",
        label: "Mark as soon within",
        help: "Alerts this close are shown as soon.",
        kind: "number",
        min: 0,
        max: 60,
        unit: "days",
      },
    ],
  },
  {
    title: "Insights",
    description: "How readily the app tells you something looks different.",
    fields: [
      {
        key: "insightRisePct",
        label: "A category is above usual at",
        help: "150 means one and a half times what it usually is by this day.",
        kind: "number",
        min: 110,
        max: 1000,
        unit: "% of usual",
      },
      {
        key: "insightRiseMinSharePct",
        label: "…and the extra is at least",
        help: "Share of this month's spending, so tiny changes stay quiet.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "% of spending",
      },
      {
        key: "insightBigPaymentSharePct",
        label: "Call out one payment at",
        help: "A single payment this share of the month's spending is named.",
        kind: "number",
        min: 1,
        max: 100,
        unit: "% of spending",
      },
      {
        key: "insightNewPayeeSharePct",
        label: "Mention a new payee at",
        help: "A first-time payee worth at least this share of the month.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "% of spending",
      },
      {
        key: "insightSavingRateDeltaPts",
        label: "Mention a change in what you keep past",
        help: "Percentage points against your earlier months.",
        kind: "number",
        min: 1,
        max: 100,
        unit: "points",
      },
      {
        key: "insightIdleCashMonths",
        label: "Cash is idle above",
        help: "Months of spending held in bank and cash.",
        kind: "number",
        min: 1,
        max: 120,
        unit: "months",
      },
      {
        key: "insightHistoryMonths",
        label: "Compare against the last",
        help: "Months of earlier history.",
        kind: "number",
        min: 1,
        max: 24,
        unit: "months",
      },
      {
        key: "insightOutlierMultiple",
        label: "Point out a payment this many times the usual",
        help: "So a one-off purchase can be marked one-time and not skew your averages.",
        kind: "number",
        min: 2,
        max: 1000,
        unit: "times",
      },
      {
        key: "insightFxMismatchPct",
        label: "Point out a currency transfer this far from the rate on file",
        help: "A transfer between two currencies whose own rate differs from the saved exchange rate by more than this may be a typing slip or a poor exchange.",
        kind: "number",
        min: 1,
        max: 50,
        unit: "%",
      },
      {
        key: "insightMinHistoryMonths",
        label: "Need at least this many whole months",
        help: "Before the app says what is usual for you. A half month at the start never counts.",
        kind: "number",
        min: 1,
        max: 12,
        unit: "months",
      },
      {
        key: "goodSavingRatePct",
        label: "A good share of income to keep",
        help: "Shown in green on the home screen.",
        kind: "number",
        min: 0,
        max: 100,
        unit: "% of income",
      },
      {
        key: "budgetWarnPct",
        label: "Warn on a budget once this much is spent",
        help: "Share of what is available in the budget line.",
        kind: "number",
        min: 1,
        max: 100,
        unit: "%",
      },
      {
        key: "insightMinDayOfMonth",
        label: "Stay quiet until day",
        help: "Early in the month there is too little to compare.",
        kind: "number",
        min: 1,
        max: 28,
        unit: "of the month",
      },
      {
        key: "duplicateChargeMinAmount",
        label: "Only for payments of at least",
        help: "Smaller repeat payments (two teas, two recharges) are never called double charges.",
        kind: "number",
        min: 0,
        max: 1000000,
        unit: "currency units",
      },
      {
        key: "insightMinIncomeSharePct",
        label: "Compare with income once this much has arrived",
        help: "A late salary is not a shortfall: income comparisons wait until this share of a usual month's income is in.",
        kind: "number",
        min: 1,
        max: 100,
        unit: "% of usual income",
      },
      {
        key: "duplicateChargeDays",
        label: "Same payment twice within",
        help: "Same payee, amount and account looks like a double charge.",
        kind: "number",
        min: 1,
        max: 30,
        unit: "days",
      },
    ],
  },
  {
    title: "Tax dates",
    description:
      "General Indian tax and GST dates as reminders. They are a starting point, not advice: confirm each date for you with your accountant.",
    fields: [
      {
        key: "statutoryReminders",
        label: "Remind me of tax and GST dates",
        help: "Advance tax, Form 16, return dates, the year-end tax-saving deadline and GST returns.",
        kind: "boolean",
      },
      {
        key: "showTaxEstimates",
        label: "Show an estimate of the tax on my investment sales",
        help: "On the Investments page, under Sales and gains. An estimate from public rules, not a tax return: check it with your accountant.",
        kind: "boolean",
      },
      {
        key: "statutoryAudiences",
        label: "Which apply to you",
        help: "Businesses with books in the app are always shown the GST and audit dates.",
        kind: "multi",
        options: [
          { value: "taxpayer", label: "I pay advance tax or claim 80C/80D" },
          { value: "salaried", label: "I get a salary (Form 16)" },
          { value: "business", label: "I run a business (GST, audit)" },
        ],
      },
    ],
  },
  {
    title: "Money rules",
    description: "Rules of thumb behind totals, plans and matching.",
    fields: [
      {
        key: "carryCategoryToSamePayee",
        label: "When I choose a category, put the same payee there too",
        help: "Payments to the same payee, however the bank wrote them (UPI, card, transfer), follow your choice. Anything you chose yourself stays as it is, and you get an Undo.",
        kind: "boolean",
      },
      {
        key: "taxRatesBp",
        label: "Tax rates offered on invoices",
        help: "Percentages, separated by commas, for example 0, 5, 12, 18, 28.",
        kind: "rates",
      },
      {
        key: "defaultTaxRateBp",
        label: "A new invoice line starts at",
        help: "In basis points: 1800 is 18%.",
        kind: "number",
        min: 0,
        max: 10000,
        unit: "bp",
      },
      {
        key: "invoiceDueDays",
        label: "Invoices fall due after",
        help: "Days from the issue date, unless you change it on the invoice.",
        kind: "number",
        min: 0,
        max: 365,
        unit: "days",
      },
      {
        key: "fixedBillToleranceBp",
        label: "A fixed bill may differ by",
        help: "Basis points of the expected amount and still match its payment.",
        kind: "number",
        min: 0,
        max: 10000,
        unit: "bp",
      },
      {
        key: "variableBillToleranceBp",
        label: "A variable bill may differ by",
        help: "Electricity, cards and the like change every month, so the band is wider.",
        kind: "number",
        min: 0,
        max: 10000,
        unit: "bp",
      },
      {
        key: "pendingInLeftToSpend",
        label: "Hold back money you owe in “left to spend”",
        help: "What you have promised to pay people this month is set aside.",
        kind: "boolean",
      },
      {
        key: "fxLookbackDays",
        label: "Use an exchange rate up to",
        help: "Older rates are not used; the amount is left out and counted instead.",
        kind: "number",
        min: 1,
        max: 365,
        unit: "days old",
      },
      {
        key: "fxStaleAfterDays",
        label: "Show the rate's date when older than",
        help: "Net worth then says which day's rate it used.",
        kind: "number",
        min: 0,
        max: 365,
        unit: "days",
      },
      {
        key: "planBasisMonths",
        label: "Plan reads income and spending over",
        help: "Months of history the plan averages.",
        kind: "number",
        min: 1,
        max: 12,
        unit: "months",
      },
      {
        key: "budgetHistoryMonths",
        label: "Budget suggestions look back",
        help: "Months used for a typical month.",
        kind: "number",
        min: 1,
        max: 24,
        unit: "months",
      },
      {
        key: "goalPaceDays",
        label: "Goal pace is read over",
        help: "Days of recent saving.",
        kind: "number",
        min: 14,
        max: 365,
        unit: "days",
      },
      {
        key: "transferMatchDays",
        label: "Match transfers within",
        help: "Two legs this many days apart pair up on their own.",
        kind: "number",
        min: 0,
        max: 31,
        unit: "days",
      },
      {
        key: "transferFxToleranceBp",
        label: "Allow a converted transfer to differ by",
        help: "In basis points: 1000 is 10%.",
        kind: "number",
        min: 0,
        max: 5000,
        unit: "bp",
      },
    ],
  },
  {
    title: "Statements, refunds and duplicates",
    description:
      "How the app treats money that comes back, rows that arrive twice and payments not yet posted.",
    fields: [
      {
        key: "refundAttribution",
        label: "A confirmed refund counts",
        help: "original: against the purchase it undoes, in that month and category. received: as money received the day it arrives.",
        kind: "text",
        list: ["original", "received"],
      },
      {
        key: "refundLookbackDays",
        label: "Look for a refund's purchase up to",
        help: "A credit is matched to a purchase made this many days before it.",
        kind: "number",
        min: 1,
        max: 365,
        unit: "days",
      },
      {
        key: "pendingMatchDays",
        label: "Match a pending payment within",
        help: "A statement row posts a pending payment of the same amount this many days apart.",
        kind: "number",
        min: 0,
        max: 31,
        unit: "days",
      },
      {
        key: "importDuplicateDays",
        label: "Flag a repeated imported row within",
        help: "Same amount as a row already held, this many days apart, and you are asked.",
        kind: "number",
        min: 0,
        max: 7,
        unit: "days",
      },
    ],
  },
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
].map((label, i) => ({ value: String(i + 1), label }));

/** The numbers and rules the app used to keep inside its code: here they are yours to change. */
export function HouseholdRules() {
  const me = useMe();
  const qc = useQueryClient();
  const canEdit = me.data?.user.role === "owner" || me.data?.user.role === "admin";
  const q = useQuery({ queryKey: ["household-settings"], queryFn: () => api<Payload>("/api/settings") });
  const [draft, setDraft] = useState<Values>({});
  useEffect(() => {
    if (q.data) setDraft(q.data.settings);
  }, [q.data]);

  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf(
        "timeZone",
      );
    } catch {
      return ["Asia/Kolkata", "UTC"];
    }
  }, []);

  const dirty = useMemo(() => {
    if (!q.data) return {};
    const out: Values = {};
    for (const [k, v] of Object.entries(draft))
      if (JSON.stringify(v) !== JSON.stringify(q.data.settings[k])) out[k] = v;
    return out;
  }, [draft, q.data]);

  const save = useMutation({
    mutationFn: (body: { set?: Values; reset?: string[] }) => api("/api/settings", { method: "PATCH", body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["household-settings"] });
      await qc.invalidateQueries({ queryKey: qk.me });
      await invalidateMoney(qc);
      toast.success("Saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isPending || !q.data) return <Skeleton className="h-48 lg:col-span-2" />;
  const data = q.data;

  function input(f: FieldSpec, p: Record<string, unknown>) {
    const value = draft[f.key];
    const changed = data.changed.includes(f.key);
    const common = { ...p, disabled: !canEdit };
    if (f.kind === "boolean")
      return (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            {...common}
            type="checkbox"
            checked={value === true}
            onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.checked }))}
            className="size-4"
          />
          <span>{value === true ? "On" : "Off"}</span>
        </label>
      );
    if (f.kind === "multi")
      return (
        <div className="flex flex-wrap gap-x-5">
          {f.options.map((o) => (
            <label key={o.value} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={!canEdit}
                className="size-4"
                checked={((value as string[] | undefined) ?? []).includes(o.value)}
                onChange={(e) =>
                  setDraft((d) => {
                    const now = new Set((d[f.key] as string[] | undefined) ?? []);
                    if (e.target.checked) now.add(o.value);
                    else now.delete(o.value);
                    return { ...d, [f.key]: [...now] };
                  })
                }
              />
              {o.label}
            </label>
          ))}
        </div>
      );
    if (f.kind === "rates")
      return (
        <Input
          {...common}
          defaultValue={((value as number[] | undefined) ?? []).map((bp) => bp / 100).join(", ")}
          onBlur={(e) => {
            const parsed = e.target.value
              .split(/[,\s]+/)
              .filter((x) => x !== "")
              .map((x) => Math.round(Number(x) * 100));
            if (parsed.length > 0 && parsed.every((n) => Number.isInteger(n) && n >= 0 && n <= 10000))
              setDraft((d) => ({ ...d, [f.key]: parsed }));
          }}
        />
      );
    if (f.kind === "month")
      return (
        <Select
          {...common}
          value={String(value ?? "4")}
          onValueChange={(v) => setDraft((d) => ({ ...d, [f.key]: Number(v) }))}
          options={MONTHS}
        />
      );
    if (f.kind === "number")
      return (
        <div className="flex items-center gap-2">
          <Input
            {...common}
            type="number"
            inputMode="numeric"
            min={f.min}
            max={f.max}
            value={String(value ?? "")}
            onChange={(e) =>
              setDraft((d) => ({ ...d, [f.key]: e.target.value === "" ? "" : Number(e.target.value) }))
            }
            className="max-w-28"
          />
          {f.unit ? <span className="text-sm text-muted-foreground">{f.unit}</span> : null}
          {changed && canEdit ? (
            <button
              type="button"
              onClick={() => save.mutate({ reset: [f.key] })}
              className="ml-auto inline-flex min-h-9 cursor-pointer items-center gap-1 text-xs text-muted-foreground underline"
              aria-label={`Put ${f.label} back to the default`}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" /> Default {String(data.defaults[f.key])}
            </button>
          ) : null}
        </div>
      );
    const list = f.list ?? (f.key === "timezone" ? zones : []);
    return (
      <>
        <Input
          {...common}
          list={`list-${f.key}`}
          value={String(value ?? "")}
          onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
        />
        <datalist id={`list-${f.key}`}>
          {list.map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
      </>
    );
  }

  return (
    <Card id="rules" className="scroll-mt-20 lg:col-span-2" data-section="household-rules">
      <CardHeader
        title={trl("Household rules")}
        description={
          canEdit
            ? "The numbers behind alerts, insights, plans and totals. Change what suits your household; every value has a default."
            : "The numbers behind alerts, insights, plans and totals. The owner or an admin can change them."
        }
      />
      <CardBody className="space-y-8">
        {GROUPS.map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h3 className="text-sm font-semibold">{g.title}</h3>
            <p className="text-sm text-muted-foreground">{g.description}</p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {g.fields.map((f) => (
                <Field key={f.key} label={f.label} help={f.help}>
                  {(p) => input(f, p as Record<string, unknown>)}
                </Field>
              ))}
            </div>
          </section>
        ))}
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              loading={save.isPending}
              disabled={Object.keys(dirty).length === 0}
              onClick={() => {
                const clean: Values = {};
                for (const [k, v] of Object.entries(dirty)) if (v !== "") clean[k] = v;
                save.mutate({ set: clean });
              }}
            >
              {trl("Save changes")}
            </Button>
            {Object.keys(dirty).length > 0 ? (
              <span className="text-sm text-muted-foreground">
                {Object.keys(dirty).length} unsaved change{Object.keys(dirty).length === 1 ? "" : "s"}
              </span>
            ) : null}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
