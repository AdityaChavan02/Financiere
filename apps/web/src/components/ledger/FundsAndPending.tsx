import { DEFAULT_CURRENCY } from "@financer/core";
import { HandCoins, PiggyBank, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MoneyText } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useLedger, useLedgerWrites } from "@/lib/ledger";
import { dateLabel } from "@/lib/money";
import { useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { EntityFormDialog, type FieldDef } from "./EntityForm";

import { trl } from "@/lib/i18n";
// ------------------------------------------------------------------ sinking funds
interface Fund {
  id: string;
  name: string;
  targetMinor: string;
  targetOn: string | null;
  status: string;
  currency: string;
  notes: string;
  savedMinor: string;
  remainingMinor: string;
  percent: number;
  monthlyNeededMinor: string | null;
}

const FUND_FIELDS: FieldDef[] = [
  { key: "name", label: "What is it for", type: "text", required: true, placeholder: "School fees" },
  { key: "targetMinor", label: "How much you will need", type: "money", required: true },
  {
    key: "targetOn",
    label: "When you will need it",
    type: "date",
    help: "We work out the monthly amount from this.",
  },
  { key: "notes", label: "Notes", type: "textarea" },
];
const MOVE_FIELDS: FieldDef[] = [
  { key: "amountMinor", label: "Amount", type: "money", required: true },
  { key: "onDate", label: "Date", type: "date" },
  { key: "note", label: "Note", type: "text" },
];

/** Money set aside, a little at a time, for a cost you know is coming. */
export function SinkingFunds() {
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const list = useLedger<{ funds: Fund[] }>("sinking-funds");
  const w = useLedgerWrites("sinking-funds");
  const [creating, setCreating] = useState(false);
  const [move, setMove] = useState<{ fund: Fund; sign: 1 | -1 } | null>(null);
  const [deleting, setDeleting] = useState<Fund | null>(null);
  const funds = list.data?.funds ?? [];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{trl("Sinking funds")}</h2>
          <p className="text-sm text-muted-foreground">
            {trl("Put a little aside each month for a cost you know is coming, so it never lands all at once.")}
          </p>
        </div>
        {canWrite ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> New fund
          </Button>
        ) : null}
      </div>
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : funds.length === 0 ? (
        <Card>
          <EmptyState
            icon={<PiggyBank />}
            title={trl("No sinking funds yet")}
            description={trl("School fees, insurance renewal, a wedding. Name it, say how much and when, and we show what to set aside each month.")}
          />
        </Card>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2" aria-label={trl("Sinking funds")}>
          {funds.map((f) => (
            <li key={f.id}>
              <Card data-entity="sinking-fund">
                <CardBody className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold">{f.name}</h3>
                      <p className="text-sm text-muted-foreground">
                        {f.targetOn ? `Needed by ${dateLabel(f.targetOn)}` : "No date set"}
                      </p>
                    </div>
                    {f.status !== "active" ? <Badge className="capitalize">{f.status}</Badge> : null}
                  </div>
                  <div>
                    <div className="flex items-baseline justify-between text-sm">
                      <MoneyText
                        minor={f.savedMinor}
                        currency={f.currency}
                        tone="plain"
                        className="font-semibold"
                      />
                      <span className="text-muted-foreground">
                        of <MoneyText minor={f.targetMinor} currency={f.currency} tone="plain" />
                      </span>
                    </div>
                    <div
                      className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted"
                      role="img"
                      aria-label={`${f.percent.toFixed(0)}% saved`}
                    >
                      <div
                        className={cn("h-full rounded-full", f.percent >= 100 ? "bg-success" : "bg-brand")}
                        style={{ width: `${Math.max(f.percent, f.percent > 0 ? 2 : 0)}%` }}
                      />
                    </div>
                  </div>
                  {f.monthlyNeededMinor && BigInt(f.remainingMinor) > 0n ? (
                    <p className="text-sm">
                      Set aside{" "}
                      <MoneyText
                        minor={f.monthlyNeededMinor}
                        currency={f.currency}
                        tone="plain"
                        className="font-semibold"
                      />{" "}
                      a month to get there.
                    </p>
                  ) : null}
                  {canWrite ? (
                    <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-2">
                      <span className="flex gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setMove({ fund: f, sign: 1 })}>
                          {trl("Add money")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setMove({ fund: f, sign: -1 })}>
                          {trl("Take out")}
                        </Button>
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Delete ${f.name}`}
                        onClick={() => setDeleting(f)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  ) : null}
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <EntityFormDialog
        open={creating}
        onOpenChange={setCreating}
        title={trl("New sinking fund")}
        fields={FUND_FIELDS}
        initial={{}}
        currency={currency}
        onSave={async (body) => {
          await w.create.mutateAsync(body);
          toast.success("Fund created");
        }}
      />
      <EntityFormDialog
        open={move !== null}
        onOpenChange={(o) => !o && setMove(null)}
        title={move ? `${move.sign === 1 ? "Add money to" : "Take money out of"} ${move.fund.name}` : ""}
        fields={MOVE_FIELDS}
        initial={{ onDate: new Date().toLocaleDateString("en-CA") }}
        currency={move?.fund.currency ?? currency}
        onSave={async (body) => {
          if (!move) return;
          const amount = BigInt(String(body.amountMinor ?? "0")) * BigInt(move.sign);
          await w.action.mutateAsync({
            id: move.fund.id,
            path: "contributions",
            body: { ...body, amountMinor: amount.toString(), onDate: body.onDate ?? undefined },
          });
          toast.success("Updated");
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "this fund"}?`}
        description={trl("Its record of savings is removed. The money itself is wherever you keep it.")}
        confirmLabel="Delete fund"
        loading={w.remove.isPending}
        onConfirm={() => deleting && w.remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </div>
  );
}

// ------------------------------------------------------------------ pending money
interface Pending {
  id: string;
  direction: "receivable" | "payable";
  counterparty: string;
  description: string;
  amountMinor: string;
  dueOn: string | null;
  status: string;
  currency: string;
  settledMinor: string;
  outstandingMinor: string;
  overdue: boolean;
}
interface PendingData {
  items: Pending[];
  totals: { receivableMinor: string; payableMinor: string };
}

const PENDING_FIELDS: FieldDef[] = [
  {
    key: "direction",
    label: "Which way",
    type: "select",
    required: true,
    options: [
      { value: "receivable", label: "Someone owes us" },
      { value: "payable", label: "We owe someone" },
    ],
  },
  { key: "counterparty", label: "Who", type: "text", required: true },
  { key: "amountMinor", label: "Amount", type: "money", required: true },
  { key: "dueOn", label: "Due by", type: "date" },
  { key: "description", label: "What for", type: "text" },
];
const SETTLE_FIELDS: FieldDef[] = [
  { key: "amountMinor", label: "Amount paid", type: "money", required: true },
  { key: "onDate", label: "Date", type: "date" },
  { key: "note", label: "Note", type: "text" },
];

/** Money other people owe the household, and money it owes: tracked until it is settled. */
export function PendingMoney() {
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const list = useLedger<PendingData>("pending");
  const w = useLedgerWrites("pending");
  const [creating, setCreating] = useState(false);
  const [settling, setSettling] = useState<Pending | null>(null);
  const [deleting, setDeleting] = useState<Pending | null>(null);
  const open = (list.data?.items ?? []).filter((i) => i.status === "open");
  const done = (list.data?.items ?? []).filter((i) => i.status !== "open");

  const group = (title: string, items: Pending[], total: string, tone: "success" | "danger") => (
    <Card>
      <CardHeader
        title={title}
        action={
          <MoneyText
            minor={total}
            currency={currency}
            tone="plain"
            className={cn("text-base font-semibold", tone === "success" ? "text-success" : "text-danger")}
          />
        }
      />
      <CardBody>
        {items.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{trl("Nothing outstanding.")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((i) => (
              <li
                key={i.id}
                data-entity="pending"
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{i.counterparty}</span>
                  <span className="block text-xs text-muted-foreground">
                    {i.description ? `${i.description} · ` : ""}
                    {i.dueOn ? `due ${dateLabel(i.dueOn)}` : "no due date"}
                    {i.overdue ? " · overdue" : ""}
                    {BigInt(i.settledMinor) > 0n ? " · part paid" : ""}
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <MoneyText
                    minor={i.outstandingMinor}
                    currency={i.currency}
                    tone="plain"
                    className={cn("font-semibold", i.overdue && "text-danger")}
                  />
                  {canWrite ? (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => setSettling(i)}>
                        {i.direction === "receivable" ? "Received" : "Paid"}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8"
                        aria-label={`Delete ${i.counterparty}`}
                        onClick={() => setDeleting(i)}
                      >
                        <Trash2 />
                      </Button>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{trl("Owed to you, and by you")}</h2>
          <p className="text-sm text-muted-foreground">
            {trl("Loans to friends, deposits, a bill you have not paid yet. Mark it as paid, in parts if needed.")}
          </p>
        </div>
        {canWrite ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> Add
          </Button>
        ) : null}
      </div>
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : (list.data?.items.length ?? 0) === 0 ? (
        <Card>
          <EmptyState
            icon={<HandCoins />}
            title={trl("Nothing pending")}
            description={trl("When someone owes you money, or you owe a person, note it here so it is not forgotten.")}
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {group(
            "To receive",
            open.filter((i) => i.direction === "receivable"),
            list.data?.totals.receivableMinor ?? "0",
            "success",
          )}
          {group(
            "To pay",
            open.filter((i) => i.direction === "payable"),
            list.data?.totals.payableMinor ?? "0",
            "danger",
          )}
        </div>
      )}
      {done.length > 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {done.length} settled earlier are kept in the record.
        </p>
      ) : null}

      <EntityFormDialog
        open={creating}
        onOpenChange={setCreating}
        title={trl("Add pending money")}
        fields={PENDING_FIELDS}
        initial={{ direction: "receivable" }}
        currency={currency}
        onSave={async (body) => {
          await w.create.mutateAsync(body);
          toast.success("Added");
        }}
      />
      <EntityFormDialog
        open={settling !== null}
        onOpenChange={(o) => !o && setSettling(null)}
        title={
          settling
            ? `${settling.direction === "receivable" ? "Received from" : "Paid to"} ${settling.counterparty}`
            : ""
        }
        description={settling ? "Part payments are fine. It closes itself when nothing is left." : undefined}
        fields={SETTLE_FIELDS}
        initial={{
          amountMinor: settling?.outstandingMinor ?? "",
          onDate: new Date().toLocaleDateString("en-CA"),
        }}
        currency={settling?.currency ?? currency}
        onSave={async (body) => {
          if (!settling) return;
          await w.action.mutateAsync({
            id: settling.id,
            path: "settle",
            body: { ...body, onDate: body.onDate ?? undefined },
          });
          toast.success("Recorded");
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.counterparty ?? "this"}?`}
        description={trl("Its payments are removed with it. Settle it instead if the money has changed hands.")}
        confirmLabel="Delete"
        loading={w.remove.isPending}
        onConfirm={() => deleting && w.remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
      />
    </div>
  );
}
