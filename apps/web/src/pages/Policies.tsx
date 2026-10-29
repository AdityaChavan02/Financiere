import { DEFAULT_CURRENCY } from "@financer/core";
import { Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { EntityFormDialog, type FieldDef } from "@/components/ledger/EntityForm";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { useLedger, useLedgerWrites } from "@/lib/ledger";
import { dateLabel } from "@/lib/money";
import { useMe, usePeople } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Policy {
  id: string;
  name: string;
  insurer: string;
  policyNo: string;
  kind: string;
  personId: string | null;
  coverMinor: string | null;
  premiumMinor: string | null;
  frequency: string;
  nextDueOn: string | null;
  startsOn: string | null;
  endsOn: string | null;
  status: string;
  nominee: string;
  currency: string;
  notes: string;
  annualPremiumMinor: string;
  /** the bill made from this premium, when there is one */
  billId: string | null;
}
interface Data {
  currency: string;
  policies: Policy[];
  totals: { annualPremiumMinor: string; coverMinor: string };
}

const KINDS = [
  { value: "health", label: "Health" },
  { value: "life", label: "Life" },
  { value: "term", label: "Term" },
  { value: "vehicle", label: "Vehicle" },
  { value: "home", label: "Home" },
  { value: "travel", label: "Travel" },
  { value: "other", label: "Other" },
];
const FREQ = [
  { value: "monthly", label: "Every month" },
  { value: "quarterly", label: "Every three months" },
  { value: "semiannual", label: "Every six months" },
  { value: "annual", label: "Every year" },
  { value: "single", label: "One payment" },
];
const FREQ_SHORT: Record<string, string> = {
  monthly: "a month",
  quarterly: "a quarter",
  semiannual: "every 6 months",
  annual: "a year",
  single: "once",
};
const STATUS = [
  { value: "active", label: "Active" },
  { value: "lapsed", label: "Lapsed" },
  { value: "matured", label: "Matured" },
  { value: "claimed", label: "Claimed" },
  { value: "cancelled", label: "Cancelled" },
];
const FIELDS: FieldDef[] = [
  { key: "name", label: "Name", type: "text", required: true, placeholder: "Family health cover" },
  { key: "insurer", label: "Insurer", type: "text" },
  { key: "policyNo", label: "Policy number", type: "text", more: true },
  { key: "kind", label: "Kind", type: "select", options: KINDS },
  { key: "personId", label: "Who is covered", type: "person" },
  { key: "coverMinor", label: "Cover amount", type: "money" },
  { key: "premiumMinor", label: "Premium", type: "money" },
  { key: "frequency", label: "Premium paid", type: "select", options: FREQ },
  { key: "nextDueOn", label: "Next premium due", type: "date" },
  { key: "startsOn", label: "Started on", type: "date", more: true },
  { key: "endsOn", label: "Ends on", type: "date", more: true },
  { key: "status", label: "Status", type: "select", more: true, options: STATUS },
  { key: "nominee", label: "Nominee", type: "text", more: true },
  { key: "notes", label: "Notes", type: "textarea", more: true },
];

function daysTo(iso: string): number {
  const today = new Date().toLocaleDateString("en-CA");
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export function PoliciesPage() {
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const list = useLedger<Data>("policies");
  const w = useLedgerWrites("policies");
  const people = usePeople();
  const [editing, setEditing] = useState<Policy | "new" | null>(null);
  const [deleting, setDeleting] = useState<Policy | null>(null);
  const all = list.data?.policies ?? [];
  const active = all.filter((p) => p.status === "active");
  const other = all.filter((p) => p.status !== "active");
  const personName = new Map((people.data ?? []).map((p) => [p.id, p.name]));

  const card = (p: Policy) => {
    const due = p.nextDueOn ? daysTo(p.nextDueOn) : null;
    return (
      <li key={p.id}>
        <Card data-entity="policy">
          <CardBody className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold">{p.name}</h2>
                <p className="text-sm text-muted-foreground">
                  {[
                    p.insurer,
                    p.kind[0]?.toUpperCase() + p.kind.slice(1),
                    p.personId ? personName.get(p.personId) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <Badge tone={p.status === "active" ? "success" : "neutral"} className="capitalize">
                {p.status}
              </Badge>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">{trl("Cover")}</dt>
                <dd>
                  {p.coverMinor ? (
                    <MoneyText
                      minor={p.coverMinor}
                      currency={p.currency}
                      tone="plain"
                      className="font-semibold"
                    />
                  ) : (
                    "Not set"
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{trl("Premium")}</dt>
                <dd>
                  {p.premiumMinor ? (
                    <>
                      <MoneyText
                        minor={p.premiumMinor}
                        currency={p.currency}
                        tone="plain"
                        className="font-semibold"
                      />{" "}
                      <span className="text-xs text-muted-foreground">{FREQ_SHORT[p.frequency]}</span>
                    </>
                  ) : (
                    "Not set"
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{trl("Next due")}</dt>
                <dd>
                  {p.nextDueOn ? (
                    <>
                      {dateLabel(p.nextDueOn)}{" "}
                      {due !== null && due <= 30 ? (
                        <Badge tone={due < 0 ? "danger" : due <= 7 ? "warning" : "neutral"}>
                          {due < 0 ? `${-due} days late` : due === 0 ? "today" : `in ${due} days`}
                        </Badge>
                      ) : null}
                    </>
                  ) : (
                    "Not set"
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{trl("Ends")}</dt>
                <dd>{p.endsOn ? dateLabel(p.endsOn) : "Not set"}</dd>
              </div>
            </dl>
            {p.billId ? (
              <p className="text-xs text-muted-foreground">
                The premium is tracked as a bill: paying it closes the bill and moves the date on.{" "}
                <Link className="text-primary-text underline underline-offset-2" to="/bills">
                  {trl("See it in Bills")}
                </Link>
              </p>
            ) : null}
            {p.policyNo || p.nominee ? (
              <p className="text-xs text-muted-foreground">
                {p.policyNo ? `Policy ${p.policyNo}` : ""}
                {p.policyNo && p.nominee ? " · " : ""}
                {p.nominee ? `Nominee ${p.nominee}` : ""}
              </p>
            ) : null}
            {canWrite ? (
              <div className="flex justify-end gap-1 border-t border-border pt-2">
                <Button size="sm" variant="ghost" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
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
              </div>
            ) : null}
          </CardBody>
        </Card>
      </li>
    );
  };

  return (
    <>
      <PageHeader
        title={trl("Policies")}
        description={trl("Insurance cover, what it costs, and when the next premium is due.")}
        actions={
          canWrite ? (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" /> Add a policy
            </Button>
          ) : undefined
        }
      />
      {list.isPending ? (
        <Skeleton className="h-48" />
      ) : all.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ShieldCheck />}
            title={trl("No policies yet")}
            description={trl("Add health, life, vehicle or home insurance. You will be reminded before each premium is due.")}
            action={
              canWrite ? (
                <Button variant="primary" onClick={() => setEditing("new")}>
                  <Plus aria-hidden="true" /> Add a policy
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <section aria-label={trl("Totals")} className="mb-4 grid gap-3 sm:grid-cols-2">
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Total cover")}</p>
              <p className="mt-1 text-2xl font-semibold">
                <MoneyText
                  minor={list.data?.totals.coverMinor ?? "0"}
                  currency={currency}
                  tone="plain"
                  className="font-semibold"
                />
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Premiums in a year")}</p>
              <p className="mt-1 text-2xl font-semibold">
                <MoneyText
                  minor={list.data?.totals.annualPremiumMinor ?? "0"}
                  currency={currency}
                  tone="plain"
                  className="font-semibold"
                />
              </p>
            </Card>
          </section>
          <Tabs defaultValue="active">
            <TabsList aria-label={trl("Policy status")}>
              <TabsTrigger value="active">Active ({active.length})</TabsTrigger>
              <TabsTrigger value="other">Lapsed, matured or closed ({other.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="active" className="mt-3 outline-none">
              <ul className="grid gap-4 lg:grid-cols-2" aria-label={trl("Active policies")}>
                {active.map(card)}
              </ul>
              {active.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{trl("No active policies.")}</p>
              ) : null}
            </TabsContent>
            <TabsContent value="other" className="mt-3 outline-none">
              <ul className="grid gap-4 lg:grid-cols-2" aria-label={trl("Other policies")}>
                {other.map(card)}
              </ul>
              {other.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{trl("Nothing here.")}</p>
              ) : null}
            </TabsContent>
          </Tabs>
        </>
      )}

      <EntityFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? "Add a policy" : "Edit policy"}
        fields={FIELDS}
        initial={
          editing && editing !== "new"
            ? (editing as unknown as Record<string, unknown>)
            : { kind: "health", frequency: "annual", status: "active" }
        }
        currency={currency}
        onSave={async (body) => {
          if (editing && editing !== "new") await w.patch.mutateAsync({ id: editing.id, body });
          else await w.create.mutateAsync(body);
          toast.success("Saved");
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Remove ${deleting?.name ?? "this policy"}?`}
        description={trl("If it simply ended, change its status instead so you keep the record.")}
        confirmLabel="Remove policy"
        loading={w.remove.isPending}
        onConfirm={() => deleting && w.remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}
