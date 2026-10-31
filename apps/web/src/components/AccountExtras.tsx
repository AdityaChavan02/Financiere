/**
 * The parts of the accounts screen that depend on what kind of account it is:
 *  - TypeFields: the extra questions (loan terms, card limit, property area, vehicle make...)
 *  - ValueDialog: "what is it worth / what does the statement say" for any account
 *  - LoanPlan: the repayment schedule
 *  - ExchangeRatesCard: rates used to add up accounts held in other currencies
 */
import { SUBTYPES } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MoneyInput } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { DialogClose } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel, fmt, minorToInputText, parseAmountText } from "@/lib/money";
import { type Prepayment, parsePrepayments, prepaymentsToText } from "@/lib/loan-facts";
import { errorMessage, invalidateMoney } from "@/lib/queries";
import type { Account } from "@/lib/types";

import { trl } from "@/lib/i18n";
// ------------------------------------------------------------------ kind-specific facts in a form
export type Facts = Record<string, string>;

export const VALUATION_KINDS = new Set(["property", "vehicle", "other_asset", "other_liability", "other"]);
export const LIABILITY_KINDS = new Set(["credit_card", "loan", "other_liability"]);

/** "8.5" -> 850 basis points; null when it is not a sensible percentage. */
function percentToBp(text: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number(`${m[2] ?? ""}00`.slice(0, 2));
  return bp <= 10000 ? bp : null;
}
const bpToPercent = (bp: unknown) => (typeof bp === "number" ? String(bp / 100) : "");

export function factsFromDetails(kind: string, d: Record<string, unknown>, currency: string): Facts {
  const money = (v: unknown) => (typeof v === "string" && v ? minorToInputText(BigInt(v), currency) : "");
  const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
  switch (kind) {
    case "loan":
      return {
        rate: bpToPercent(d.rateBp),
        term: str(d.termMonths),
        start: str(d.startDate),
        principal: money(d.originalPrincipalMinor),
        rateMode: d.onRateChange === "keep-payment" ? "keep-payment" : "keep-term",
        prepayments: prepaymentsToText(d.prepayments as Prepayment[] | undefined, currency),
      };
    case "credit_card":
      return {
        limit: money(d.creditLimitMinor),
        apr: bpToPercent(d.aprBp),
        minimum: money(d.minimumPaymentMinor),
        dueDay: str(d.dueDay),
      };
    case "property":
      return { area: str(d.areaValue), areaUnit: str(d.areaUnit) || "sqft", year: str(d.yearBuilt) };
    case "vehicle":
      return { make: str(d.make), model: str(d.model), year: str(d.year), registration: str(d.registration) };
    default:
      return {};
  }
}

/** Facts typed in the form -> the `details` object the API validates. Returns an error message instead on bad input. */
export function detailsFromFacts(
  kind: string,
  f: Facts,
  currency: string,
): { details: Record<string, unknown> } | { error: string } {
  const out: Record<string, unknown> = {};
  const money = (text: string | undefined, label: string): string | undefined | { error: string } => {
    if (!text?.trim()) return undefined;
    const v = parseAmountText(text, currency);
    if (v === null || v < 0n) return { error: `${label}: enter an amount like 250000` };
    return v.toString();
  };
  const set = (key: string, v: string | undefined | { error: string }) => {
    if (v && typeof v === "object") throw new Error(v.error);
    if (v !== undefined) out[key] = v;
  };
  try {
    if (kind === "loan") {
      if (f.rate?.trim()) {
        const bp = percentToBp(f.rate);
        if (bp === null) return { error: "Interest rate: enter a percentage like 8.5" };
        out.rateBp = bp;
      }
      if (f.term?.trim()) {
        const n = Number(f.term);
        if (!Number.isInteger(n) || n < 1 || n > 720) return { error: "Term: whole months, 1 to 720" };
        out.termMonths = n;
      }
      if (f.start) out.startDate = f.start;
      set("originalPrincipalMinor", money(f.principal, "Original loan amount"));
      out.onRateChange = f.rateMode === "keep-payment" ? "keep-payment" : "keep-term";
      const extra = parsePrepayments(f.prepayments ?? "", currency);
      if ("error" in extra) return { error: extra.error };
      out.prepayments = extra.list;
    } else if (kind === "credit_card") {
      set("creditLimitMinor", money(f.limit, "Credit limit"));
      set("minimumPaymentMinor", money(f.minimum, "Minimum payment"));
      if (f.apr?.trim()) {
        const bp = percentToBp(f.apr);
        if (bp === null) return { error: "APR: enter a percentage like 42" };
        out.aprBp = bp;
      }
      if (f.dueDay?.trim()) {
        const n = Number(f.dueDay);
        if (!Number.isInteger(n) || n < 1 || n > 28) return { error: "Due day: 1 to 28" };
        out.dueDay = n;
      }
    } else if (kind === "property") {
      if (f.area?.trim()) {
        const n = Number(f.area);
        if (!Number.isInteger(n) || n < 0) return { error: "Area: a whole number" };
        out.areaValue = n;
      }
      out.areaUnit = f.areaUnit || "sqft";
      if (f.year?.trim()) {
        const n = Number(f.year);
        if (!Number.isInteger(n) || n < 1800 || n > 2100) return { error: "Year built: like 2015" };
        out.yearBuilt = n;
      }
    } else if (kind === "vehicle") {
      if (f.make?.trim()) out.make = f.make.trim();
      if (f.model?.trim()) out.model = f.model.trim();
      if (f.registration?.trim()) out.registration = f.registration.trim();
      if (f.year?.trim()) {
        const n = Number(f.year);
        if (!Number.isInteger(n) || n < 1900 || n > 2100) return { error: "Year: like 2021" };
        out.year = n;
      }
    } else if (kind === "investment" || kind === "crypto") {
      out.taxTreatment = f.taxTreatment || "taxable";
    }
  } catch (e) {
    return { error: (e as Error).message };
  }
  return { details: out };
}

export function SubtypeSelect({
  kind,
  value,
  onChange,
}: {
  kind: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const options = SUBTYPES[kind];
  if (!options) return null;
  return (
    <Field label={trl("More precisely")}>
      {(p) => (
        <Select
          {...p}
          value={value}
          onValueChange={onChange}
          options={options.map((o) => ({ value: o.value, label: o.label }))}
          allowEmpty
          emptyLabel={trl("Not specified")}
          placeholder={trl("Not specified")}
        />
      )}
    </Field>
  );
}

export function TypeFields({
  kind,
  facts,
  setFacts,
}: {
  kind: string;
  facts: Facts;
  setFacts: (f: Facts) => void;
}) {
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setFacts({ ...facts, [k]: e.target.value });
  if (kind === "loan") {
    return (
      <fieldset className="space-y-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">{trl("Loan terms")}</legend>
        <p className="text-sm text-muted-foreground">
          {trl("Fill these in to see the monthly payment and payoff date.")}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trl("Interest rate (% a year)")}>
            {(p) => <Input {...p} inputMode="decimal" value={facts.rate ?? ""} onChange={set("rate")} />}
          </Field>
          <Field label={trl("Term (months)")}>
            {(p) => <Input {...p} inputMode="numeric" value={facts.term ?? ""} onChange={set("term")} />}
          </Field>
          <Field label={trl("Original loan amount")}>
            {(p) => (
              <Input {...p} inputMode="decimal" value={facts.principal ?? ""} onChange={set("principal")} />
            )}
          </Field>
          <Field label={trl("First instalment month starts after")}>
            {(p) => <Input {...p} type="date" value={facts.start ?? ""} onChange={set("start")} />}
          </Field>
          <Field label={trl("When the bank changes the rate")}>
            {(p) => (
              <Select
                {...p}
                value={facts.rateMode ?? "keep-term"}
                onValueChange={(v) => setFacts({ ...facts, rateMode: v })}
                options={[
                  { value: "keep-term", label: trl("The payment changes, the end date stays") },
                  { value: "keep-payment", label: trl("The payment stays, the loan gets longer or shorter") },
                ]}
              />
            )}
          </Field>
        </div>
        <Field label={trl("Extra payments (one per line: 15/03/2027 200000)")}>
          {(p) => (
            <Textarea
              {...p}
              rows={3}
              value={facts.prepayments ?? ""}
              onChange={(e) => setFacts({ ...facts, prepayments: e.target.value })}
            />
          )}
        </Field>
        <p className="text-xs text-muted-foreground">
          {trl("Add the word lower at the end of a line if the extra payment should lower the payment instead of ending the loan sooner.")}
        </p>
      </fieldset>
    );
  }
  if (kind === "credit_card") {
    return (
      <fieldset className="space-y-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">{trl("Card details")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trl("Credit limit")}>
            {(p) => <Input {...p} inputMode="decimal" value={facts.limit ?? ""} onChange={set("limit")} />}
          </Field>
          <Field label={trl("APR (% a year)")}>
            {(p) => <Input {...p} inputMode="decimal" value={facts.apr ?? ""} onChange={set("apr")} />}
          </Field>
          <Field label={trl("Minimum payment")}>
            {(p) => (
              <Input {...p} inputMode="decimal" value={facts.minimum ?? ""} onChange={set("minimum")} />
            )}
          </Field>
          <Field label={trl("Payment due day (1 to 28)")}>
            {(p) => <Input {...p} inputMode="numeric" value={facts.dueDay ?? ""} onChange={set("dueDay")} />}
          </Field>
        </div>
      </fieldset>
    );
  }
  if (kind === "property") {
    return (
      <fieldset className="space-y-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">{trl("Property details")}</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={trl("Area")}>
            {(p) => <Input {...p} inputMode="numeric" value={facts.area ?? ""} onChange={set("area")} />}
          </Field>
          <Field label={trl("Unit")}>
            {(p) => (
              <Select
                {...p}
                value={facts.areaUnit || "sqft"}
                onValueChange={(v) => setFacts({ ...facts, areaUnit: v })}
                options={[
                  { value: "sqft", label: "sq ft" },
                  { value: "sqm", label: "sq m" },
                  { value: "acre", label: "acre" },
                ]}
              />
            )}
          </Field>
          <Field label={trl("Year built")}>
            {(p) => <Input {...p} inputMode="numeric" value={facts.year ?? ""} onChange={set("year")} />}
          </Field>
        </div>
      </fieldset>
    );
  }
  if (kind === "vehicle") {
    return (
      <fieldset className="space-y-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">{trl("Vehicle details")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trl("Make")}>
            {(p) => <Input {...p} value={facts.make ?? ""} onChange={set("make")} maxLength={60} />}
          </Field>
          <Field label={trl("Model")}>
            {(p) => <Input {...p} value={facts.model ?? ""} onChange={set("model")} maxLength={60} />}
          </Field>
          <Field label={trl("Year")}>
            {(p) => <Input {...p} inputMode="numeric" value={facts.year ?? ""} onChange={set("year")} />}
          </Field>
          <Field label={trl("Registration number")}>
            {(p) => (
              <Input {...p} value={facts.registration ?? ""} onChange={set("registration")} maxLength={20} />
            )}
          </Field>
        </div>
      </fieldset>
    );
  }
  if (kind === "investment" || kind === "crypto") {
    return (
      <Field label={trl("Tax treatment")}>
        {(p) => (
          <Select
            {...p}
            value={facts.taxTreatment || "taxable"}
            onValueChange={(v) => setFacts({ ...facts, taxTreatment: v })}
            options={[
              { value: "taxable", label: "Taxable" },
              { value: "tax_deferred", label: "Tax-deferred" },
              { value: "tax_exempt", label: "Tax-exempt" },
            ]}
          />
        )}
      </Field>
    );
  }
  return null;
}

// ------------------------------------------------------------------ value / reconcile
interface Valuation {
  id: string;
  valuedOn: string;
  amountMinor: string;
  note: string;
  /** the adjusting entry this reconciliation made, when the recorded balance differed (signed), else null */
  adjustmentMinor: string | null;
}

export function ValueDialogBody({ account, onDone }: { account: Account; onDone: () => void }) {
  const qc = useQueryClient();
  const liability = LIABILITY_KINDS.has(account.kind);
  const hasRegister = !VALUATION_KINDS.has(account.kind);
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const current = BigInt(account.balanceMinor);
  const [amount, setAmount] = useState<bigint | null>(current < 0n ? -current : current);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();

  const history = useQuery({
    queryKey: ["valuations", account.id],
    queryFn: async () =>
      (await api<{ valuations: Valuation[] }>(`/api/accounts/${account.id}/valuations`)).valuations,
  });
  const save = useMutation({
    mutationFn: (body: object) =>
      api<{ adjustmentMinor?: string }>(`/api/accounts/${account.id}/valuations`, { method: "POST", body }),
    onSuccess: async (res) => {
      await invalidateMoney(qc);
      await qc.invalidateQueries({ queryKey: ["valuations", account.id] });
      const gap = BigInt(res.adjustmentMinor ?? "0");
      toast.success(
        !hasRegister
          ? trl("Value updated")
          : gap === 0n
            ? trl("Balance reconciled. It already matched.")
            : trl("Balance reconciled. One adjusting entry of {amount} closed the gap.", { amount: fmt(gap < 0n ? -gap : gap, account.currency) }),
      );
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/accounts/${account.id}/valuations/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await invalidateMoney(qc);
      await qc.invalidateQueries({ queryKey: ["valuations", account.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        {hasRegister
          ? "Enter the balance your statement or app shows. If it differs from what is recorded here, one adjusting entry closes the gap; it is not counted as income or spending."
          : `Enter what this ${liability ? "debt is now" : "is worth today"}. Net worth uses the latest value.`}
      </p>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (amount === null) return setError("Enter an amount, or 0");
          setError(undefined);
          const signed = liability ? -amount : amount;
          save.mutate({ valuedOn: date, amountMinor: signed.toString(), note });
        }}
      >
        <Field
          label={liability ? "Amount owed" : hasRegister ? "Balance on that day" : "Value"}
          required
          error={error}
        >
          {(p) => <MoneyInput {...p} valueMinor={amount} currency={account.currency} onChange={setAmount} />}
        </Field>
        <Field label={trl("Date")} required>
          {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label={trl("Note")} help="Optional, such as the source of the figure.">
          {(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />}
        </Field>
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="secondary">{trl("Cancel")}</Button>
          </DialogClose>
          <Button type="submit" variant="primary" loading={save.isPending}>
            {hasRegister ? "Reconcile" : "Save value"}
          </Button>
        </div>
      </form>

      {(history.data ?? []).length > 0 ? (
        <section aria-labelledby="val-h">
          <h3 id="val-h" className="mb-2 text-sm font-semibold">
            {trl("History")}
          </h3>
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {(history.data ?? []).slice(0, 12).map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="text-muted-foreground">{dateLabel(v.valuedOn)}</span>
                <span className="tnum">
                  {fmt(liability ? -BigInt(v.amountMinor) : BigInt(v.amountMinor), account.currency)}
                  {v.adjustmentMinor ? (
                    <span className="block text-xs text-muted-foreground">
                      {BigInt(v.adjustmentMinor) > 0n
                        ? trl("Adjusted up by {amount} to match", { amount: fmt(BigInt(v.adjustmentMinor), account.currency) })
                        : trl("Adjusted down by {amount} to match", { amount: fmt(-BigInt(v.adjustmentMinor), account.currency) })}
                    </span>
                  ) : null}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove value from ${dateLabel(v.valuedOn)}`}
                  onClick={() => remove.mutate(v.id)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ loan plan
interface LoanPlanData {
  complete: boolean;
  currency?: string;
  monthlyPaymentMinor?: string;
  totalInterestMinor?: string;
  totalPaidMinor?: string;
  payoffDate?: string;
  outstandingMinor: string;
  plannedBalanceMinor?: string;
  instalmentsPaid?: number;
  instalments?: {
    n: number;
    date: string;
    paymentMinor: string;
    interestMinor: string;
    principalMinor: string;
    balanceMinor: string;
  }[];
}

export function LoanPlanBody({ account }: { account: Account }) {
  const plan = useQuery({
    queryKey: ["loan", account.id],
    queryFn: () => api<LoanPlanData>(`/api/accounts/${account.id}/loan`),
  });
  const [all, setAll] = useState(false);
  if (plan.isPending) return <Skeleton className="h-40" />;
  const p = plan.data;
  if (!p?.complete || !p.instalments) {
    return (
      <p className="text-sm text-muted-foreground">
        {trl("Add the interest rate, term and original amount to this loan (Edit) to see its repayment plan.")}
      </p>
    );
  }
  const cur = account.currency;
  const rows = all ? p.instalments : p.instalments.slice(0, 12);
  const stat = (label: string, value: string) => (
    <div className="rounded-lg bg-muted p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="tnum mt-0.5 text-base font-semibold">{value}</p>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {stat("Monthly payment", fmt(BigInt(p.monthlyPaymentMinor ?? "0"), cur))}
        {stat("Pays off", p.payoffDate ? dateLabel(p.payoffDate) : "-")}
        {stat("Total interest", fmt(BigInt(p.totalInterestMinor ?? "0"), cur))}
        {stat("Owed now", fmt(BigInt(p.outstandingMinor), cur))}
      </div>
      {p.plannedBalanceMinor !== undefined ? (
        <p className="text-sm text-muted-foreground">
          On the plan you would owe {fmt(BigInt(p.plannedBalanceMinor), cur)} after {p.instalmentsPaid ?? 0}{" "}
          payments.
          {BigInt(p.outstandingMinor) > BigInt(p.plannedBalanceMinor) ? (
            <Badge tone="warning" className="ml-2">
              {trl("Behind plan")}
            </Badge>
          ) : (
            <Badge tone="success" className="ml-2">
              {trl("On or ahead of plan")}
            </Badge>
          )}
        </p>
      ) : null}
      <div
        className="max-h-72 overflow-auto rounded-lg border border-border"
        // scrollable regions must be reachable by keyboard
        // biome-ignore lint/a11y/noNoninteractiveTabindex: scroll container needs focus for keyboard users
        tabIndex={0}
        role="region"
        aria-label={trl("Repayment schedule")}
      >
        <table className="w-full text-sm">
          <caption className="sr-only">{trl("Repayment schedule")}</caption>
          <thead className="sticky top-0 bg-card">
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                #
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                {trl("Date")}
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                {trl("Payment")}
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                {trl("Interest")}
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                {trl("Balance")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.n} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-1.5 text-muted-foreground">{r.n}</td>
                <td className="tnum py-1.5 pr-3">{dateLabel(r.date)}</td>
                <td className="tnum py-1.5 pr-3 text-right">{fmt(BigInt(r.paymentMinor), cur)}</td>
                <td className="tnum py-1.5 pr-3 text-right">{fmt(BigInt(r.interestMinor), cur)}</td>
                <td className="tnum py-1.5 pr-3 text-right">{fmt(BigInt(r.balanceMinor), cur)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.instalments.length > 12 ? (
        <Button variant="secondary" size="sm" onClick={() => setAll((a) => !a)}>
          {all ? "Show the first year only" : `Show all ${p.instalments.length} payments`}
        </Button>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ exchange rates
interface FxData {
  baseCurrency: string;
  provider: "off" | "frankfurter";
  rates: { id: string; from: string; to: string; date: string; rate: string; source: string }[];
  missing: string[];
}

export function ExchangeRatesCard({ canWrite }: { canWrite: boolean }) {
  const qc = useQueryClient();
  const fx = useQuery({ queryKey: ["fx"], queryFn: () => api<FxData>("/api/exchange-rates") });
  const [from, setFrom] = useState("");
  const [rate, setRate] = useState("");
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [error, setError] = useState<string | undefined>();
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["fx"] });
    await invalidateMoney(qc);
  };
  const save = useMutation({
    mutationFn: (body: object) => api("/api/exchange-rates", { method: "PUT", body }),
    onSuccess: async () => {
      await refresh();
      setRate("");
      toast.success("Rate saved");
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/exchange-rates/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const auto = useMutation({
    mutationFn: () => api("/api/exchange-rates/refresh", { method: "POST", body: {} }),
    onSuccess: async () => {
      toast.success("Rates are being updated");
      setTimeout(() => void refresh(), 4000);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const d = fx.data;
  if (!d) return null;
  const needs = d.missing;
  if (needs.length === 0 && d.rates.length === 0) return null;
  const pick = from || needs[0] || "";

  return (
    <Card className="mt-8">
      <CardHeader
        title={trl("Exchange rates")}
        description={`Used to add up accounts held in other currencies in ${d.baseCurrency}. A rate is never guessed: without one, that account is left out of net worth.`}
      />
      <CardBody className="space-y-4">
        {needs.length > 0 ? (
          <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
            No rate yet for {needs.join(", ")}. Add one below so net worth includes{" "}
            {needs.length === 1 ? "that account" : "those accounts"}.
          </p>
        ) : null}
        {d.rates.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {d.rates.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>
                  1 {r.from} = <span className="tnum font-medium">{r.rate.replace(/\.?0+$/, "")}</span> {r.to}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {dateLabel(r.date)} · {r.source}
                  {canWrite ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${r.from} to ${r.to} rate`}
                      onClick={() => remove.mutate(r.id)}
                    >
                      <Trash2 />
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {canWrite ? (
          <form
            noValidate
            className="grid gap-3 sm:grid-cols-12"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pick) return setError("Enter the currency, like USD");
              setError(undefined);
              save.mutate({ from: pick.toUpperCase(), to: d.baseCurrency, date, rate });
            }}
          >
            <div className="sm:col-span-3">
              <Field label={trl("Currency")}>
                {(p) => (
                  <Input
                    {...p}
                    value={pick}
                    onChange={(e) => setFrom(e.target.value.toUpperCase())}
                    maxLength={3}
                  />
                )}
              </Field>
            </div>
            <div className="sm:col-span-4">
              <Field label={`Rate in ${d.baseCurrency}`} error={error}>
                {(p) => (
                  <Input
                    {...p}
                    inputMode="decimal"
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                    placeholder="83.25"
                  />
                )}
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label={trl("As of")}>
                {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
              </Field>
            </div>
            <div className="flex items-end sm:col-span-2">
              <Button type="submit" variant="primary" className="w-full" loading={save.isPending}>
                {trl("Save")}
              </Button>
            </div>
          </form>
        ) : null}
        {d.provider !== "off" && canWrite ? (
          <Button variant="secondary" size="sm" loading={auto.isPending} onClick={() => auto.mutate()}>
            {trl("Update from the rate service")}
          </Button>
        ) : null}
      </CardBody>
    </Card>
  );
}
