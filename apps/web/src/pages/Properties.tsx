import { DEFAULT_CURRENCY } from "@financer/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Building2, FileText, Pencil, Plus, Trash2, TrendingUp } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { EntityFormDialog, type FieldDef } from "@/components/ledger/EntityForm";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Trend } from "@/components/viz";
import { api } from "@/lib/api";
import { useLedger, useLedgerWrites } from "@/lib/ledger";
import { dateLabel } from "@/lib/money";
import { errorMessage, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Cost {
  id: string;
  label: string;
  amountMinor: string;
  frequency: string;
  direction: "pay" | "receive";
  payer: string | null;
}
interface Property {
  id: string;
  name: string;
  kind: string;
  address: string;
  personId: string | null;
  accountId: string | null;
  loanAccountId: string | null;
  loan: { accountId: string; name: string; owedMinor: string } | null;
  equityMinor: string | null;
  growth: { totalChangePct: number | null; yearChangePct: number | null; perYearPct: number | null };
  history: { on: string; valueMinor: string }[];
  purchasedOn: string | null;
  purchaseMinor: string | null;
  valueMinor: string | null;
  valueOn: string | null;
  currency: string;
  notes: string;
  documents: number;
  costs: Cost[];
  yearlyCostMinor: string;
  yearlyIncomeMinor: string;
}

const KINDS = [
  { value: "home", label: "Home" },
  { value: "land", label: "Land" },
  { value: "vehicle", label: "Vehicle" },
  { value: "commercial", label: "Commercial" },
  { value: "other", label: "Other" },
];
const FREQ = [
  { value: "monthly", label: "Every month" },
  { value: "quarterly", label: "Every three months" },
  { value: "semiannual", label: "Every six months" },
  { value: "annual", label: "Every year" },
  { value: "one_off", label: "Once" },
];
const FREQ_SHORT: Record<string, string> = {
  monthly: "a month",
  quarterly: "a quarter",
  semiannual: "every 6 months",
  annual: "a year",
  one_off: "once",
};

const FIELDS: FieldDef[] = [
  { key: "name", label: "Name", type: "text", required: true, placeholder: "Flat in Pune" },
  { key: "kind", label: "What is it", type: "select", options: KINDS },
  { key: "address", label: "Address or details", type: "text" },
  { key: "personId", label: "In whose name", type: "person" },
  { key: "purchasedOn", label: "Bought on", type: "date", more: true },
  { key: "purchaseMinor", label: "Bought for", type: "money", more: true },
  { key: "valueMinor", label: "Worth today", type: "money", help: "Your own estimate is fine." },
  { key: "valueOn", label: "Estimate as of", type: "date", more: true },
  {
    key: "accountId",
    label: "Is this value already in one of your accounts",
    type: "account",
    help: "Choose the account if you already track this property as an account, so it is counted once in your net worth.",
    more: true,
  },
  {
    key: "loanAccountId",
    label: "Loan on it",
    type: "account",
    accountKinds: ["loan"],
    emptyLabel: "No loan",
    help: "Pick its loan account and the page shows what you own after what you owe.",
    more: true,
  },
  { key: "notes", label: "Notes", type: "textarea", more: true },
];
const VALUE_FIELDS: FieldDef[] = [
  { key: "valuedOn", label: "As of", type: "date", required: true },
  {
    key: "valueMinor",
    label: "Worth",
    type: "money",
    required: true,
    help: "Your own estimate or a valuation.",
  },
  {
    key: "source",
    label: "Where the figure comes from",
    type: "select",
    options: [
      { value: "estimate", label: "My estimate" },
      { value: "valuation", label: "A valuation" },
      { value: "sale", label: "A sale" },
    ],
  },
];
const COST_FIELDS: FieldDef[] = [
  { key: "label", label: "What for", type: "text", required: true, placeholder: "Society maintenance" },
  { key: "amountMinor", label: "Amount", type: "money", required: true },
  { key: "frequency", label: "How often", type: "select", options: FREQ },
  {
    key: "direction",
    label: "Is it money out or in",
    type: "select",
    options: [
      { value: "pay", label: "We pay it" },
      { value: "receive", label: "We receive it (rent)" },
    ],
  },
  { key: "payerPersonId", label: "Who pays or receives", type: "person" },
];

export function PropertiesPage() {
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const list = useLedger<{ properties: Property[] }>("properties");
  const w = useLedgerWrites("properties");
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Property | "new" | null>(null);
  const [deleting, setDeleting] = useState<Property | null>(null);
  const [costFor, setCostFor] = useState<Property | null>(null);
  const [valueFor, setValueFor] = useState<Property | null>(null);
  const [docsFor, setDocsFor] = useState<Property | null>(null);
  const removeCost = useMutation({
    mutationFn: (id: string) => api(`/api/ledger/property-costs/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ledger"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const items = list.data?.properties ?? [];

  return (
    <>
      <PageHeader
        title={trl("Properties")}
        description={trl("What the family owns, who pays what for it, and the papers that go with it.")}
        actions={
          canWrite ? (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" /> Add a property
            </Button>
          ) : undefined
        }
      />
      {list.isPending ? (
        <Skeleton className="h-48" />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Building2 />}
            title={trl("No properties yet")}
            description={trl("Add a home, land or a vehicle. Note what it costs to keep and who pays, and attach its documents.")}
            action={
              canWrite ? (
                <Button variant="primary" onClick={() => setEditing("new")}>
                  <Plus aria-hidden="true" /> Add a property
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2" aria-label={trl("Properties")}>
          {items.map((p) => (
            <li key={p.id} className="min-w-0">
              <Card data-entity="property" className="h-fit overflow-hidden">
                <CardBody className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold">{p.name}</h2>
                      <p className="text-sm text-muted-foreground">
                        <span className="capitalize">{p.kind}</span>
                        {p.address ? ` · ${p.address}` : ""}
                      </p>
                    </div>
                    {p.valueMinor ? (
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">{trl("Current value")}</p>
                        <MoneyText
                          minor={p.valueMinor}
                          currency={p.currency}
                          tone="plain"
                          className="text-base"
                        />
                        <Trend
                          pct={p.growth.yearChangePct ?? p.growth.totalChangePct}
                          suffix={p.growth.yearChangePct !== null ? " in a year" : " since bought"}
                        />
                      </div>
                    ) : null}
                  </div>

                  {p.history.length > 1 ? (
                    <section aria-label={trl("Value history")} className="rounded-lg bg-muted/60 px-3 py-2">
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <TrendingUp className="size-3.5" aria-hidden="true" /> Value history
                        </span>
                        <span>{p.history.length} recorded values</span>
                      </div>
                      <ValueLine
                        points={p.history}
                        label={`${p.name} value history; first and latest values shown below`}
                      />
                      <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                        <span>{dateLabel(p.history[0]?.on ?? "")}</span>
                        <span>{dateLabel(p.history[p.history.length - 1]?.on ?? "")}</span>
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {p.growth.perYearPct !== null
                          ? `About ${p.growth.perYearPct}% a year since it was bought. `
                          : ""}
                        {canWrite ? (
                          <button
                            type="button"
                            className="cursor-pointer text-primary-text underline underline-offset-2"
                            onClick={() => setValueFor(p)}
                          >
                            {trl("Record a new value")}
                          </button>
                        ) : null}
                      </p>
                    </section>
                  ) : canWrite && p.valueMinor ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      <button
                        type="button"
                        className="cursor-pointer text-primary-text underline underline-offset-2"
                        onClick={() => setValueFor(p)}
                      >
                        {trl("Record a new value")}
                      </button>{" "}
                      each year to see how it is growing.
                    </p>
                  ) : null}

                  {p.loan && p.equityMinor !== null ? (
                    <dl className="mt-3 grid grid-cols-3 gap-2 rounded-md bg-muted p-3 text-sm">
                      <div>
                        <dt className="text-xs text-muted-foreground">{trl("Worth")}</dt>
                        <dd>
                          <MoneyText minor={p.valueMinor ?? "0"} currency={p.currency} tone="plain" />
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Owed on {p.loan.name}</dt>
                        <dd>
                          <MoneyText minor={p.loan.owedMinor} currency={p.currency} tone="plain" />
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">{trl("You own")}</dt>
                        <dd className="font-semibold">
                          <MoneyText minor={p.equityMinor} currency={p.currency} tone="plain" />
                        </dd>
                      </div>
                    </dl>
                  ) : null}

                  <div className="mt-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-medium">{trl("Who pays what")}</h3>
                      {canWrite ? (
                        <Button size="sm" variant="ghost" onClick={() => setCostFor(p)}>
                          <Plus aria-hidden="true" /> Add
                        </Button>
                      ) : null}
                    </div>
                    {p.costs.length === 0 ? (
                      <p className="py-2 text-sm text-muted-foreground">
                        {trl("Nothing noted. Add tax, maintenance, a loan instalment or rent received.")}
                      </p>
                    ) : (
                      <ul className="mt-1 divide-y divide-border">
                        {p.costs.map((c) => (
                          <li
                            key={c.id}
                            className="flex min-h-11 items-center justify-between gap-2 py-1.5 text-sm"
                          >
                            <span className="min-w-0">
                              <span className="block truncate">{c.label}</span>
                              <span className="block text-xs text-muted-foreground">
                                {c.direction === "receive" ? "Received by" : "Paid by"}{" "}
                                {c.payer ?? "the household"}
                              </span>
                            </span>
                            <span className="flex items-center gap-1">
                              <span className="tnum text-right">
                                <MoneyText
                                  minor={c.amountMinor}
                                  currency={p.currency}
                                  tone="plain"
                                  className={c.direction === "receive" ? "text-success" : ""}
                                />
                                <span className="ml-1 text-xs text-muted-foreground">
                                  {FREQ_SHORT[c.frequency]}
                                </span>
                              </span>
                              {canWrite ? (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-8"
                                  aria-label={`Remove ${c.label}`}
                                  onClick={() => removeCost.mutate(c.id)}
                                >
                                  <Trash2 />
                                </Button>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {BigInt(p.yearlyCostMinor) > 0n || BigInt(p.yearlyIncomeMinor) > 0n ? (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Costs about <MoneyText minor={p.yearlyCostMinor} currency={p.currency} tone="plain" />{" "}
                        a year
                        {BigInt(p.yearlyIncomeMinor) > 0n ? (
                          <>
                            ; brings in{" "}
                            <MoneyText minor={p.yearlyIncomeMinor} currency={p.currency} tone="plain" />
                          </>
                        ) : null}
                        .
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <Button size="sm" variant="secondary" onClick={() => setDocsFor(p)}>
                      <FileText aria-hidden="true" /> Documents{" "}
                      {p.documents > 0 ? <Badge>{p.documents}</Badge> : null}
                    </Button>
                    {canWrite ? (
                      <span className="flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditing(p)}
                          aria-label={`Edit ${p.name}`}
                        >
                          <Pencil aria-hidden="true" /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDeleting(p)}
                          aria-label={`Delete ${p.name}`}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </span>
                    ) : null}
                  </div>
                  {p.valueOn ? (
                    <p className="mt-2 text-xs text-muted-foreground">Value as of {dateLabel(p.valueOn)}</p>
                  ) : null}
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <EntityFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? "Add a property" : "Edit property"}
        fields={FIELDS}
        initial={
          editing && editing !== "new" ? (editing as unknown as Record<string, unknown>) : { kind: "home" }
        }
        currency={currency}
        onSave={async (body) => {
          if (editing && editing !== "new") await w.patch.mutateAsync({ id: editing.id, body });
          else await w.create.mutateAsync(body);
          toast.success("Saved");
        }}
      />
      <EntityFormDialog
        open={valueFor !== null}
        onOpenChange={(o) => !o && setValueFor(null)}
        title={`Record a value: ${valueFor?.name ?? ""}`}
        fields={VALUE_FIELDS}
        initial={{ source: "estimate", valuedOn: new Date().toLocaleDateString("en-CA") }}
        currency={valueFor?.currency ?? currency}
        onSave={async (body) => {
          if (valueFor) await w.action.mutateAsync({ id: valueFor.id, path: "values", body });
          toast.success("Value recorded");
        }}
      />
      <EntityFormDialog
        open={costFor !== null}
        onOpenChange={(o) => !o && setCostFor(null)}
        title={`Who pays what: ${costFor?.name ?? ""}`}
        fields={COST_FIELDS}
        initial={{ frequency: "monthly", direction: "pay" }}
        currency={costFor?.currency ?? currency}
        onSave={async (body) => {
          if (costFor) await w.action.mutateAsync({ id: costFor.id, path: "costs", body });
        }}
      />
      <Dialog open={docsFor !== null} onOpenChange={(o) => !o && setDocsFor(null)}>
        <DialogContent
          title={`Documents: ${docsFor?.name ?? ""}`}
          description={trl("Deeds, tax receipts, agreements.")}
          side="right"
        >
          {docsFor ? <DocumentsPanel propertyId={docsFor.id} defaultType="agreement" /> : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Remove ${deleting?.name ?? "this property"}?`}
        description={trl("Its cost notes go with it. Documents stay in your Documents list.")}
        confirmLabel="Remove property"
        loading={w.remove.isPending}
        onConfirm={() => deleting && w.remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

/** A small line of what it was worth over time; the figures are in the sentence beside it. */
function ValueLine({ points, label }: { points: { on: string; valueMinor: string }[]; label: string }) {
  const vals = points.map((p) => Number(BigInt(p.valueMinor)));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const t0 = Date.parse(points[0]?.on ?? "");
  const t1 = Date.parse(points[points.length - 1]?.on ?? "");
  const dt = t1 - t0 || 1;
  const xy = points.map((p, i) => {
    const x = 8 + ((Date.parse(p.on) - t0) / dt) * 224;
    const y = 48 - (((vals[i] ?? 0) - lo) / span) * 36;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `8,52 ${xy.join(" ")} 232,52`;
  return (
    <svg viewBox="0 0 240 58" role="img" aria-label={label} className="h-16 w-full text-chart-1">
      <line x1="4" y1="52" x2="236" y2="52" stroke="var(--border)" strokeWidth="1" />
      <polygon points={area} fill="currentColor" opacity="0.1" />
      <polyline
        points={xy.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {xy.map((pt) => (
        <circle
          key={pt}
          cx={pt.split(",")[0]}
          cy={pt.split(",")[1]}
          r="3"
          fill="var(--card)"
          stroke="currentColor"
          strokeWidth="2"
        />
      ))}
    </svg>
  );
}
