import { DEFAULT_CURRENCY } from "@financer/core";
import { Coins, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EntityFormDialog, type FieldDef } from "@/components/ledger/EntityForm";
import { MoneyInput, MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { api } from "@/lib/api";
import { useLedger, useLedgerWrites } from "@/lib/ledger";
import { dateLabel } from "@/lib/money";
import { errorMessage, useMe, usePeople } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Holding {
  id: string;
  name: string;
  kind: string;
  quantity: number;
  unit: string;
  rateKey: string;
  unitRateMinor: string | null;
  purchaseMinor: string | null;
  purchasedOn: string | null;
  maturesOn: string | null;
  status: "held" | "sold" | "pledged" | "gifted";
  statusNote: string;
  statusOn: string | null;
  soldMinor: string | null;
  personId: string | null;
  location: string;
  currency: string;
  notes: string;
  rateMinor: string | null;
  rateOn: string | null;
  valueMinor: string | null;
}
interface Data {
  currency: string;
  holdings: Holding[];
  totals: { valueMinor: string; costMinor: string; gainMinor: string };
  rates: { rateKey: string; rateMinor: string; onDate: string }[];
}

const KINDS = [
  { value: "gold", label: "Gold" },
  { value: "silver", label: "Silver" },
  { value: "jewellery", label: "Jewellery" },
  { value: "sgb", label: "Sovereign gold bond" },
  { value: "bond", label: "Bond" },
  { value: "fd", label: "Fixed deposit" },
  { value: "rd", label: "Recurring deposit" },
  { value: "other", label: "Other" },
];
const UNITS = [
  { value: "g", label: "grams" },
  { value: "kg", label: "kilograms" },
  { value: "oz", label: "ounces" },
  { value: "unit", label: "units" },
  { value: "piece", label: "pieces" },
];
const STATUS = [
  { value: "held", label: "We hold it" },
  { value: "pledged", label: "Pledged (kept as security)" },
  { value: "sold", label: "Sold" },
  { value: "gifted", label: "Gifted" },
];
const FIELDS: FieldDef[] = [
  { key: "name", label: "Name", type: "text", required: true, placeholder: "Wedding necklace" },
  { key: "kind", label: "What is it", type: "select", options: KINDS },
  { key: "quantity", label: "How much", type: "number", required: true },
  { key: "unit", label: "In what unit", type: "select", options: UNITS },
  {
    key: "rateKey",
    label: "Daily rate name",
    type: "text",
    placeholder: "gold-24k",
    help: "Everything with the same name is revalued when you update that rate once.",
  },
  {
    key: "unitRateMinor",
    label: "Fixed rate per unit",
    type: "money",
    more: true,
    help: "Used when there is no daily rate.",
  },
  { key: "purchaseMinor", label: "Paid in total", type: "money" },
  { key: "purchasedOn", label: "Bought on", type: "date", more: true },
  { key: "maturesOn", label: "Matures on", type: "date", more: true, help: "For bonds and deposits." },
  { key: "status", label: "Status", type: "select", options: STATUS },
  {
    key: "statusNote",
    label: "To whom or why",
    type: "text",
    more: true,
    help: "For example: pledged to the bank, gifted to Asha.",
  },
  { key: "statusOn", label: "Status date", type: "date", more: true },
  { key: "soldMinor", label: "Sold for", type: "money", more: true },
  { key: "personId", label: "Whose it is", type: "person", more: true },
  { key: "location", label: "Where it is kept", type: "text", more: true, placeholder: "Bank locker" },
  { key: "notes", label: "Notes", type: "textarea", more: true },
];

/** `embedded` is the same screen as a tab inside Investments: no page heading of its own, the add button sits above the list. */
export function HoldingsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const list = useLedger<Data>("holdings");
  const w = useLedgerWrites("holdings");
  const people = usePeople();
  const [editing, setEditing] = useState<Holding | "new" | null>(null);
  const [deleting, setDeleting] = useState<Holding | null>(null);
  const all = list.data?.holdings ?? [];
  const personName = new Map((people.data ?? []).map((p) => [p.id, p.name]));
  const live = all.filter((h) => h.status === "held" || h.status === "pledged");
  const closed = all.filter((h) => h.status === "sold" || h.status === "gifted");
  const keys = [
    ...new Set([
      ...all.map((h) => h.rateKey).filter(Boolean),
      ...(list.data?.rates ?? []).map((r) => r.rateKey),
    ]),
  ];

  const row = (h: Holding) => (
    <li key={h.id} data-entity="holding" className="flex flex-wrap items-center justify-between gap-3 py-3">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{h.name}</span>
          {h.status !== "held" ? (
            <Badge tone={h.status === "pledged" ? "warning" : "neutral"} className="capitalize">
              {h.status}
            </Badge>
          ) : null}
        </span>
        <span className="block text-xs text-muted-foreground">
          {h.quantity} {h.unit}
          {h.rateMinor ? (
            <>
              {" "}
              at <MoneyText minor={h.rateMinor} currency={h.currency} tone="plain" />
              {h.rateOn ? ` (${dateLabel(h.rateOn)})` : ""}
            </>
          ) : (
            " · no rate yet"
          )}
          {h.personId && personName.get(h.personId) ? ` · ${personName.get(h.personId)}` : ""}
          {h.location ? ` · ${h.location}` : ""}
          {h.maturesOn ? ` · matures ${dateLabel(h.maturesOn)}` : ""}
          {h.statusNote ? ` · ${h.statusNote}` : ""}
        </span>
      </span>
      <span className="flex items-center gap-2">
        <span className="tnum text-right text-sm">
          {h.status === "sold" && h.soldMinor ? (
            <>
              <MoneyText minor={h.soldMinor} currency={h.currency} tone="plain" className="font-semibold" />
              <span className="block text-xs text-muted-foreground">{trl("sold")}</span>
            </>
          ) : h.valueMinor ? (
            <>
              <MoneyText minor={h.valueMinor} currency={h.currency} tone="plain" className="font-semibold" />
              {h.purchaseMinor ? (
                <span className="block text-xs text-muted-foreground">
                  <MoneyText
                    minor={BigInt(h.valueMinor) - BigInt(h.purchaseMinor)}
                    currency={h.currency}
                    showIcon
                  />
                </span>
              ) : null}
            </>
          ) : (
            <span className="text-muted-foreground">{trl("Set a rate")}</span>
          )}
        </span>
        {canWrite ? (
          <span className="flex">
            <Button size="icon" variant="ghost" aria-label={`Edit ${h.name}`} onClick={() => setEditing(h)}>
              <Pencil />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Delete ${h.name}`}
              onClick={() => setDeleting(h)}
            >
              <Trash2 />
            </Button>
          </span>
        ) : null}
      </span>
    </li>
  );

  return (
    <>
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {trl("Gold, silver, bonds and deposits, valued at today's rate.")}
          </p>
          {canWrite ? (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" /> Add a holding
            </Button>
          ) : null}
        </div>
      ) : (
        <PageHeader
          title={trl("Holdings")}
          description={trl("Gold, silver, bonds and deposits, valued at today's rate.")}
          actions={
            canWrite ? (
              <Button variant="primary" onClick={() => setEditing("new")}>
                <Plus aria-hidden="true" /> Add a holding
              </Button>
            ) : undefined
          }
        />
      )}
      {list.isPending ? (
        <Skeleton className="h-48" />
      ) : all.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Coins />}
            title={trl("No holdings yet")}
            description={trl("Add gold, silver, jewellery, bonds or deposits. Update one daily rate and every item using it is revalued.")}
            action={
              canWrite ? (
                <Button variant="primary" onClick={() => setEditing("new")}>
                  <Plus aria-hidden="true" /> Add a holding
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <section aria-label={trl("Totals")} className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Worth today")}</p>
              <p className="mt-1 text-2xl font-semibold">
                <MoneyText
                  minor={list.data?.totals.valueMinor ?? "0"}
                  currency={currency}
                  tone="plain"
                  className="font-semibold"
                />
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Paid")}</p>
              <p className="mt-1 text-2xl font-semibold">
                <MoneyText
                  minor={list.data?.totals.costMinor ?? "0"}
                  currency={currency}
                  tone="plain"
                  className="font-semibold"
                />
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Gain or loss")}</p>
              <p className="mt-1 text-2xl font-semibold">
                <MoneyText
                  minor={list.data?.totals.gainMinor ?? "0"}
                  currency={currency}
                  showIcon
                  className="font-semibold"
                />
              </p>
            </Card>
          </section>

          {keys.length > 0 && canWrite ? (
            <Card className="mt-4">
              <CardHeader
                title={trl("Today's rates")}
                description={trl("One change revalues everything that uses the name.")}
              />
              <CardBody>
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {keys.map((k) => (
                    <RateRow
                      key={k}
                      rateKey={k}
                      current={list.data?.rates.find((r) => r.rateKey === k)}
                      currency={currency}
                      onSaved={w.refresh}
                    />
                  ))}
                </ul>
              </CardBody>
            </Card>
          ) : null}

          <Tabs defaultValue="held" className="mt-4">
            <TabsList aria-label={trl("Holdings views")}>
              <TabsTrigger value="held">Held ({live.length})</TabsTrigger>
              <TabsTrigger value="closed">Sold or gifted ({closed.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="held" className="mt-3 outline-none">
              <Card>
                <CardBody>
                  {live.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">{trl("Nothing held right now.")}</p>
                  ) : (
                    <ul className="divide-y divide-border" aria-label={trl("Holdings")}>
                      {live.map(row)}
                    </ul>
                  )}
                </CardBody>
              </Card>
            </TabsContent>
            <TabsContent value="closed" className="mt-3 outline-none">
              <Card>
                <CardBody>
                  {closed.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">{trl("Nothing sold or gifted.")}</p>
                  ) : (
                    <ul className="divide-y divide-border" aria-label={trl("Sold or gifted holdings")}>
                      {closed.map(row)}
                    </ul>
                  )}
                </CardBody>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}

      <EntityFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? "Add a holding" : "Edit holding"}
        fields={FIELDS}
        initial={
          editing && editing !== "new"
            ? (editing as unknown as Record<string, unknown>)
            : { kind: "gold", unit: "g", status: "held", quantity: 1 }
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
        title={`Remove ${deleting?.name ?? "this holding"}?`}
        description={trl("If it was sold or given away, set its status instead so the history stays.")}
        confirmLabel="Remove holding"
        loading={w.remove.isPending}
        onConfirm={() => deleting && w.remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

function RateRow({
  rateKey,
  current,
  currency,
  onSaved,
}: {
  rateKey: string;
  current?: { rateMinor: string; onDate: string };
  currency: string;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState<bigint | null>(current ? BigInt(current.rateMinor) : null);
  const [busy, setBusy] = useState(false);
  const label = `Rate for ${rateKey}`;
  return (
    <li className="space-y-1.5">
      <Field label={rateKey} help={current ? `Last set ${dateLabel(current.onDate)}` : "No rate yet"}>
        {(p) => (
          <div className="flex gap-2">
            <MoneyInput
              {...p}
              aria-label={label}
              valueMinor={value}
              currency={currency}
              onChange={setValue}
            />
            <Button
              variant="secondary"
              loading={busy}
              disabled={value === null}
              onClick={async () => {
                if (value === null) return;
                setBusy(true);
                try {
                  await api("/api/ledger/holding-rates", {
                    method: "PUT",
                    body: { rateKey, rateMinor: value.toString() },
                  });
                  await onSaved();
                  toast.success(`${rateKey} updated`);
                } catch (e) {
                  toast.error(errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {trl("Save")}
            </Button>
          </div>
        )}
      </Field>
    </li>
  );
}
