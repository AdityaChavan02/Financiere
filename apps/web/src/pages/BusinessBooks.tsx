import { computeInvoice, parseQuantityMilli, SETTINGS_DEFAULTS } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Download, FileText, Lock, Plus, Trash2, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { MoneyInput, MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api, download } from "@/lib/api";
import { dateLabel, fmt } from "@/lib/money";
import { errorMessage, useHouseholdSettings, useMe } from "@/lib/queries";
import { useBusinesses } from "./Business";

import { trl } from "@/lib/i18n";
interface Overview {
  cashMinor: string;
  receivableMinor: string;
  payableMinor: string;
  monthIncomeMinor: string;
  monthExpenseMinor: string;
  monthProfitMinor: string;
  overdueCount: number;
  overdueMinor: string;
}
interface Party {
  id: string;
  name: string;
  kind: "customer" | "supplier";
  gstin: string;
  email: string;
  phone: string;
  outstandingMinor: string;
}
interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  type: string;
  systemKey: string | null;
}
interface InvoiceRow {
  id: string;
  kind: "sale" | "purchase";
  number: string;
  supplierRef: string;
  status: "posted" | "void";
  party: string;
  partyId: string;
  issueOn: string;
  dueOn: string;
  subtotalMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor: string;
}

const today = () => new Date().toLocaleDateString("en-CA");

function useBook<T>(businessId: string, path: string, key: string, enabled = true) {
  return useQuery({
    queryKey: ["book", businessId, key],
    enabled,
    queryFn: () => api<T>(`/api/businesses/${businessId}/${path}`),
  });
}

export function BusinessBooksPage() {
  const { id = "" } = useParams();
  const businesses = useBusinesses();
  const me = useMe();
  const biz = (businesses.data ?? []).find((b) => b.id === id);
  const [tab, setTab] = useState("overview");
  if (businesses.isPending) return <Skeleton className="h-64" />;
  if (!biz) {
    return (
      <EmptyState
        icon={<FileText />}
        title={trl("Business not found")}
        description={trl("It may have been removed, or you may not have access.")}
        action={
          <Button asChild>
            <Link to="/business">{trl("All businesses")}</Link>
          </Button>
        }
      />
    );
  }
  const isAdmin = me.data?.user.role === "owner" || me.data?.user.role === "admin";
  const canWrite = me.data?.user.role !== "viewer";
  const currency = biz.currency;

  return (
    <>
      <PageHeader
        title={biz.name}
        description={
          [
            biz.gstin ? `GSTIN ${biz.gstin}` : null,
            biz.lockThrough ? `Books closed through ${dateLabel(biz.lockThrough)}` : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined
        }
        actions={
          <Button asChild variant="ghost">
            <Link to="/business">{trl("All businesses")}</Link>
          </Button>
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList aria-label={trl("Business sections")} className="w-max">
            <TabsTrigger value="overview">{trl("Overview")}</TabsTrigger>
            <TabsTrigger value="sales">{trl("Sales")}</TabsTrigger>
            <TabsTrigger value="purchases">{trl("Purchases")}</TabsTrigger>
            <TabsTrigger value="parties">{trl("Customers &amp; suppliers")}</TabsTrigger>
            <TabsTrigger value="reports">{trl("Reports")}</TabsTrigger>
            <TabsTrigger value="journal">{trl("Journal")}</TabsTrigger>
            {isAdmin ? <TabsTrigger value="settings">{trl("Settings")}</TabsTrigger> : null}
          </TabsList>
        </div>
        <TabsContent value="overview" className="mt-5 outline-none">
          <OverviewTab id={id} currency={currency} go={setTab} canWrite={canWrite} />
        </TabsContent>
        <TabsContent value="sales" className="mt-5 outline-none">
          <InvoicesTab id={id} kind="sale" currency={currency} canWrite={canWrite} isAdmin={isAdmin} />
        </TabsContent>
        <TabsContent value="purchases" className="mt-5 outline-none">
          <InvoicesTab id={id} kind="purchase" currency={currency} canWrite={canWrite} isAdmin={isAdmin} />
        </TabsContent>
        <TabsContent value="parties" className="mt-5 outline-none">
          <PartiesTab id={id} currency={currency} canWrite={canWrite} />
        </TabsContent>
        <TabsContent value="reports" className="mt-5 outline-none">
          <ReportsTab id={id} currency={currency} booksStart={biz.booksStart} />
        </TabsContent>
        <TabsContent value="journal" className="mt-5 outline-none">
          <JournalTab id={id} currency={currency} isAdmin={isAdmin} />
        </TabsContent>
        {isAdmin ? (
          <TabsContent value="settings" className="mt-5 outline-none">
            <SettingsTab biz={biz} />
          </TabsContent>
        ) : null}
      </Tabs>
    </>
  );
}

// ------------------------------------------------------------------ overview
function OverviewTab({
  id,
  currency,
  go,
  canWrite,
}: {
  id: string;
  currency: string;
  go: (t: string) => void;
  canWrite: boolean;
}) {
  const ov = useBook<Overview>(id, "overview", "overview");
  if (ov.isPending || !ov.data) return <Skeleton className="h-40" />;
  const o = ov.data;
  const kpi = (label: string, minor: string, hint?: string, good?: boolean) => (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="tnum mt-1 text-xl font-semibold sm:text-2xl">
        <MoneyText
          minor={minor}
          currency={currency}
          tone={good ? "auto" : "plain"}
          className="font-semibold"
        />
      </p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpi("Cash and bank", o.cashMinor)}
        {kpi(
          "Customers owe you",
          o.receivableMinor,
          o.overdueCount > 0 ? `${o.overdueCount} overdue` : "Nothing overdue",
        )}
        {kpi("You owe suppliers", o.payableMinor)}
        {kpi(
          "Profit this month",
          o.monthProfitMinor,
          `In ${fmt(o.monthIncomeMinor, currency)} · Out ${fmt(o.monthExpenseMinor, currency)}`,
          true,
        )}
      </div>
      {o.overdueCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-warning-soft px-4 py-3 text-sm">
          <p className="text-warning">
            <strong>{o.overdueCount}</strong> invoice{o.overdueCount === 1 ? " is" : "s are"} past due,{" "}
            {fmt(o.overdueMinor, currency)} in total.
          </p>
          <Button size="sm" variant="secondary" onClick={() => go("sales")}>
            {trl("Review sales")}
          </Button>
        </div>
      ) : null}
      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => go("sales")}>
            <Plus aria-hidden="true" /> New invoice
          </Button>
          <Button variant="secondary" onClick={() => go("purchases")}>
            <Plus aria-hidden="true" /> Record a bill
          </Button>
          <Button variant="secondary" onClick={() => go("reports")}>
            {trl("View reports")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ invoices / bills
function InvoicesTab({
  id,
  kind,
  currency,
  canWrite,
  isAdmin,
}: {
  id: string;
  kind: "sale" | "purchase";
  currency: string;
  canWrite: boolean;
  isAdmin: boolean;
}) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["book", id, "invoices", kind],
    queryFn: async () =>
      (await api<{ invoices: InvoiceRow[] }>(`/api/businesses/${id}/invoices`, { query: { kind } })).invoices,
  });
  const [creating, setCreating] = useState(false);
  const [paying, setPaying] = useState<InvoiceRow | null>(null);
  const [voiding, setVoiding] = useState<InvoiceRow | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["book", id] });
  const voidIt = useMutation({
    mutationFn: (inv: InvoiceRow) =>
      api(`/api/businesses/${id}/invoices/${inv.id}/void`, { method: "POST", body: { date: today() } }),
    onSuccess: async () => {
      await refresh();
      setVoiding(null);
      toast.success("Voided");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const noun = kind === "sale" ? "invoice" : "bill";
  const items = list.data ?? [];
  const isOverdue = (i: InvoiceRow) =>
    i.status === "posted" && BigInt(i.paidMinor) < BigInt(i.totalMinor) && i.dueOn < today();

  return (
    <>
      <div className="mb-4 flex justify-end">
        {canWrite ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> {kind === "sale" ? "New invoice" : "Record a bill"}
          </Button>
        ) : null}
      </div>
      <Card>
        {list.isPending ? (
          <Skeleton className="m-4 h-32" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<FileText />}
            title={`No ${noun}s yet`}
            description={
              kind === "sale"
                ? "Raise your first GST invoice. Numbers are assigned in order with no gaps."
                : "Record what you buy, so input GST credit and what you owe are tracked."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">{kind === "sale" ? "Sales invoices" : "Purchase bills"}</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="px-4 py-3 font-medium">
                    {trl("Number")}
                  </th>
                  <th scope="col" className="py-3 pr-3 font-medium">
                    {kind === "sale" ? "Customer" : "Supplier"}
                  </th>
                  <th scope="col" className="py-3 pr-3 font-medium">
                    {trl("Date")}
                  </th>
                  <th scope="col" className="py-3 pr-3 font-medium">
                    {trl("Due")}
                  </th>
                  <th scope="col" className="py-3 pr-3 text-right font-medium">
                    {trl("Total")}
                  </th>
                  <th scope="col" className="py-3 pr-3 text-right font-medium">
                    {trl("Balance")}
                  </th>
                  <th scope="col" className="py-3 pr-4 text-right font-medium">
                    <span className="sr-only">{trl("Actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => {
                  const bal = BigInt(i.totalMinor) - BigInt(i.paidMinor);
                  return (
                    <tr key={i.id} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-2.5 font-medium">
                        {i.number}
                        {i.status === "void" ? <Badge className="ml-2">{trl("Void")}</Badge> : null}
                      </td>
                      <td className="max-w-[14rem] truncate py-2.5 pr-3">{i.party}</td>
                      <td className="tnum whitespace-nowrap py-2.5 pr-3 text-muted-foreground">
                        {dateLabel(i.issueOn)}
                      </td>
                      <td className="tnum whitespace-nowrap py-2.5 pr-3">
                        <span className={isOverdue(i) ? "text-danger" : "text-muted-foreground"}>
                          {dateLabel(i.dueOn)}
                        </span>
                        {isOverdue(i) ? (
                          <Badge tone="danger" className="ml-2">
                            {trl("Overdue")}
                          </Badge>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 text-right">
                        <MoneyText minor={i.totalMinor} currency={currency} tone="plain" />
                      </td>
                      <td className="py-2.5 pr-3 text-right">
                        {i.status === "void" ? (
                          <span className="text-muted-foreground">—</span>
                        ) : bal === 0n ? (
                          <Badge tone="success">{trl("Paid")}</Badge>
                        ) : (
                          <MoneyText minor={bal} currency={currency} tone="plain" />
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right">
                        <span className="inline-flex gap-1">
                          {canWrite && i.status === "posted" && bal > 0n ? (
                            <Button size="sm" variant="secondary" onClick={() => setPaying(i)}>
                              {kind === "sale" ? "Record receipt" : "Record payment"}
                            </Button>
                          ) : null}
                          {isAdmin && i.status === "posted" && BigInt(i.paidMinor) === 0n ? (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Void ${i.number}`}
                              onClick={() => setVoiding(i)}
                            >
                              <Ban />
                            </Button>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent
          title={kind === "sale" ? "New invoice" : "Record a bill"}
          side="right"
          className="max-w-2xl"
        >
          <InvoiceForm
            id={id}
            kind={kind}
            currency={currency}
            onDone={() => {
              setCreating(false);
              void refresh();
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={!!paying} onOpenChange={(o) => !o && setPaying(null)}>
        <DialogContent
          title={paying ? `${kind === "sale" ? "Receipt" : "Payment"} for ${paying.number}` : ""}
          side="right"
        >
          {paying ? (
            <PaymentForm
              id={id}
              invoice={paying}
              currency={currency}
              onDone={() => {
                setPaying(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!voiding}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={`Void ${voiding?.number ?? ""}?`}
        description={trl("A reversing entry is posted so the books stay complete. The number is never reused.")}
        confirmLabel="Void it"
        loading={voidIt.isPending}
        onConfirm={() => voiding && voidIt.mutate(voiding)}
      />
    </>
  );
}

interface LineDraft {
  description: string;
  hsn: string;
  qty: string;
  price: bigint | null;
  rateBp: number;
}

function InvoiceForm({
  id,
  kind,
  currency,
  onDone,
}: {
  id: string;
  kind: "sale" | "purchase";
  currency: string;
  onDone: () => void;
}) {
  const parties = useBook<{ parties: Party[] }>(id, "parties", "parties");
  const accounts = useBook<{ accounts: LedgerAccount[] }>(id, "accounts", "accounts");
  const qc = useQueryClient();
  // the rates on offer, the starting rate and the payment terms are the household's own settings
  const rules = useHouseholdSettings();
  const cfg = { ...SETTINGS_DEFAULTS, ...(rules.data?.settings ?? {}) } as typeof SETTINGS_DEFAULTS;
  const taxRates = cfg.taxRatesBp;
  const want = kind === "sale" ? "customer" : "supplier";
  const [partyId, setPartyId] = useState("");
  const [issueOn, setIssueOn] = useState(today());
  const [dueOn, setDueOn] = useState(() =>
    new Date(Date.now() + cfg.invoiceDueDays * 86_400_000).toLocaleDateString("en-CA"),
  );
  const [interstate, setInterstate] = useState(false);
  const [supplierRef, setSupplierRef] = useState("");
  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([
    { description: "", hsn: "", qty: "1", price: null, rateBp: cfg.defaultTaxRateBp },
  ]);
  const [error, setError] = useState<string | undefined>();

  const totals = useMemo(() => {
    try {
      const valid = lines.filter(
        (l) => l.description.trim() && l.price !== null && parseQuantityMilli(l.qty),
      );
      if (valid.length === 0) return null;
      return computeInvoice(
        valid.map((l) => ({
          description: l.description,
          quantityMilli: parseQuantityMilli(l.qty) as bigint,
          unitPriceMinor: l.price as bigint,
          taxRateBp: l.rateBp,
        })),
        interstate,
      );
    } catch {
      return null;
    }
  }, [lines, interstate]);

  const save = useMutation({
    mutationFn: (body: object) =>
      api<{ number: string }>(`/api/businesses/${id}/invoices`, { method: "POST", body }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["book", id] });
      toast.success(`${r.number} created`);
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const setLine = (i: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!partyId) return setError(`Choose a ${want}`);
        const rows = lines.filter((l) => l.description.trim() || l.price !== null);
        if (rows.length === 0) return setError("Add at least one line");
        for (const l of rows) {
          if (!l.description.trim()) return setError("Every line needs a description");
          if (!parseQuantityMilli(l.qty))
            return setError("Quantity must be a number above zero, like 2 or 1.5");
          if (l.price === null) return setError("Every line needs a price");
        }
        setError(undefined);
        save.mutate({
          kind,
          partyId,
          issueOn,
          dueOn,
          interstate,
          supplierRef,
          notes,
          expenseAccountId: kind === "purchase" && expenseAccountId ? expenseAccountId : null,
          lines: rows.map((l) => ({
            description: l.description.trim(),
            hsn: l.hsn.trim(),
            quantityMilli: (parseQuantityMilli(l.qty) as bigint).toString(),
            unitPriceMinor: (l.price as bigint).toString(),
            taxRateBp: l.rateBp,
          })),
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={kind === "sale" ? "Customer" : "Supplier"} required>
          {(p) => (
            <Select
              {...p}
              value={partyId}
              onValueChange={setPartyId}
              options={(parties.data?.parties ?? [])
                .filter((x) => x.kind === want)
                .map((x) => ({ value: x.id, label: x.name }))}
              placeholder={`Choose a ${want}`}
            />
          )}
        </Field>
        {kind === "purchase" ? (
          <Field label={trl("Supplier’s bill number")}>
            {(p) => (
              <Input
                {...p}
                value={supplierRef}
                onChange={(e) => setSupplierRef(e.target.value)}
                maxLength={60}
              />
            )}
          </Field>
        ) : null}
        <Field label={trl("Date")} required>
          {(p) => <Input {...p} type="date" value={issueOn} onChange={(e) => setIssueOn(e.target.value)} />}
        </Field>
        <Field label={trl("Due date")} required>
          {(p) => <Input {...p} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />}
        </Field>
        {kind === "purchase" ? (
          <Field label={trl("Book the cost to")} className="sm:col-span-2">
            {(p) => (
              <Select
                {...p}
                value={expenseAccountId}
                onValueChange={setExpenseAccountId}
                options={(accounts.data?.accounts ?? [])
                  .filter((a) => a.type === "expense" || a.type === "asset")
                  .map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
                allowEmpty
                emptyLabel={trl("Purchases (default)")}
                placeholder={trl("Purchases (default)")}
              />
            )}
          </Field>
        ) : null}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={interstate}
          onChange={(e) => setInterstate(e.target.checked)}
        />
        Supply to another state (IGST instead of CGST + SGST)
      </label>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">{trl("Items")}</legend>
        {lines.map((l, i) => (
          <div key={i} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-12">
            <div className="sm:col-span-12">
              <Input
                aria-label={`Item ${i + 1} description`}
                placeholder={trl("Description")}
                value={l.description}
                onChange={(e) => setLine(i, { description: e.target.value })}
                maxLength={200}
              />
            </div>
            <div className="sm:col-span-3">
              <Input
                aria-label={`Item ${i + 1} quantity`}
                inputMode="decimal"
                placeholder={trl("Qty")}
                value={l.qty}
                onChange={(e) => setLine(i, { qty: e.target.value })}
              />
            </div>
            <div className="sm:col-span-4">
              <MoneyInput
                aria-label={`Item ${i + 1} unit price`}
                valueMinor={l.price}
                currency={currency}
                onChange={(v) => setLine(i, { price: v })}
                placeholder={trl("Price")}
              />
            </div>
            <div className="sm:col-span-3">
              <Select
                aria-label={`Item ${i + 1} GST rate`}
                value={String(l.rateBp)}
                onValueChange={(v) => setLine(i, { rateBp: Number(v) })}
                options={taxRates.map((r) => ({ value: String(r), label: `Tax ${r / 100}%` }))}
              />
            </div>
            <div className="flex items-center justify-end sm:col-span-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove item ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        ))}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            setLines((ls) => [
              ...ls,
              { description: "", hsn: "", qty: "1", price: null, rateBp: cfg.defaultTaxRateBp },
            ])
          }
        >
          <Plus aria-hidden="true" /> Add an item
        </Button>
      </fieldset>

      <Field label={trl("Notes")}>
        {(p) => (
          <Textarea
            {...p}
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={1000}
          />
        )}
      </Field>

      <div className="rounded-lg bg-muted p-4 text-sm" aria-live="polite">
        <dl className="space-y-1.5">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{trl("Subtotal")}</dt>
            <dd className="tnum">{totals ? fmt(totals.subtotalMinor, currency) : "—"}</dd>
          </div>
          {totals && totals.taxMinor > 0n ? (
            interstate ? (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">IGST</dt>
                <dd className="tnum">{fmt(totals.igstMinor, currency)}</dd>
              </div>
            ) : (
              <>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">CGST</dt>
                  <dd className="tnum">{fmt(totals.cgstMinor, currency)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">SGST</dt>
                  <dd className="tnum">{fmt(totals.sgstMinor, currency)}</dd>
                </div>
              </>
            )
          ) : null}
          <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
            <dt>{trl("Total")}</dt>
            <dd className="tnum">{totals ? fmt(totals.totalMinor, currency) : "—"}</dd>
          </div>
        </dl>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {kind === "sale" ? "Create invoice" : "Save bill"}
        </Button>
      </div>
    </form>
  );
}

function PaymentForm({
  id,
  invoice,
  currency,
  onDone,
}: {
  id: string;
  invoice: InvoiceRow;
  currency: string;
  onDone: () => void;
}) {
  const accounts = useBook<{ accounts: LedgerAccount[] }>(id, "accounts", "accounts");
  const due = BigInt(invoice.totalMinor) - BigInt(invoice.paidMinor);
  const [amount, setAmount] = useState<bigint | null>(due);
  const [paidOn, setPaidOn] = useState(today());
  const bankAccounts = (accounts.data?.accounts ?? []).filter(
    (a) => a.type === "asset" && (a.systemKey === "bank" || a.systemKey === "cash"),
  );
  const [accountId, setAccountId] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | undefined>();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: object) =>
      api(`/api/businesses/${id}/invoices/${invoice.id}/payments`, { method: "POST", body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["book", id] });
      toast.success("Recorded");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const effectiveAccount = accountId || bankAccounts[0]?.id || "";
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!amount || amount <= 0n) return setError("Enter an amount above zero");
        if (amount > due) return setError(`That is more than the ${fmt(due, currency)} still due`);
        if (!effectiveAccount) return setError("Choose where the money goes");
        setError(undefined);
        save.mutate({ paidOn, amountMinor: amount.toString(), accountId: effectiveAccount, reference });
      }}
    >
      <p className="text-sm text-muted-foreground">
        Still due: <strong className="text-foreground">{fmt(due, currency)}</strong>
      </p>
      <Field label={trl("Amount")} required>
        {(p) => <MoneyInput {...p} valueMinor={amount} currency={currency} onChange={setAmount} />}
      </Field>
      <Field label={trl("Date")} required>
        {(p) => <Input {...p} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}
      </Field>
      <Field label={invoice.kind === "sale" ? "Paid into" : "Paid from"} required>
        {(p) => (
          <Select
            {...p}
            value={effectiveAccount}
            onValueChange={setAccountId}
            options={bankAccounts.map((a) => ({ value: a.id, label: a.name }))}
          />
        )}
      </Field>
      <Field label={trl("Reference")} help="Cheque number, UTR, UPI id…">
        {(p) => (
          <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
        )}
      </Field>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Record")}
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ parties
function PartiesTab({ id, currency, canWrite }: { id: string; currency: string; canWrite: boolean }) {
  const parties = useBook<{ parties: Party[] }>(id, "parties", "parties");
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"customer" | "supplier">("customer");
  const [gstin, setGstin] = useState("");
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/businesses/${id}/parties`, { method: "POST", body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["book", id] });
      setAdding(false);
      setName("");
      setGstin("");
      toast.success("Added");
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const list = parties.data?.parties ?? [];
  return (
    <>
      <div className="mb-4 flex justify-end">
        {canWrite ? (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" /> Add customer or supplier
          </Button>
        ) : null}
      </div>
      <Card>
        {list.length === 0 ? (
          <EmptyState
            icon={<Users />}
            title={trl("No customers or suppliers yet")}
            description={trl("Add the people and companies you trade with.")}
          />
        ) : (
          <ul className="divide-y divide-border">
            {list.map((p) => (
              <li key={p.id} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block text-xs text-muted-foreground capitalize">
                    {p.kind}
                    {p.gstin ? ` · ${p.gstin}` : ""}
                  </span>
                </span>
                <span className="text-right text-sm">
                  <span className="block text-xs text-muted-foreground">
                    {p.kind === "customer" ? "Owes you" : "You owe"}
                  </span>
                  <MoneyText minor={p.outstandingMinor} currency={currency} tone="plain" />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent title={trl("Add customer or supplier")} side="right">
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return setError("Enter a name");
              setError(undefined);
              save.mutate({ name: name.trim(), kind, gstin, stateCode: gstin.slice(0, 2) });
            }}
          >
            <Field label={trl("Type")}>
              {(p) => (
                <Select
                  {...p}
                  value={kind}
                  onValueChange={(v) => setKind(v as "customer" | "supplier")}
                  options={[
                    { value: "customer", label: "Customer" },
                    { value: "supplier", label: "Supplier" },
                  ]}
                />
              )}
            </Field>
            <Field label={trl("Name")} required error={error}>
              {(p) => (
                <Input
                  {...p}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={100}
                  autoFocus
                />
              )}
            </Field>
            <Field label="GSTIN" help="Optional.">
              {(p) => (
                <Input
                  {...p}
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  maxLength={15}
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Cancel")}</Button>
              </DialogClose>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {trl("Add")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ------------------------------------------------------------------ reports
type ReportKey = "trial-balance" | "profit-loss" | "balance-sheet" | "gst" | "receivables";

function ReportsTab({ id, currency, booksStart }: { id: string; currency: string; booksStart: string }) {
  const [report, setReport] = useState<ReportKey>("profit-loss");
  const fyStart = (() => {
    const n = new Date();
    return `${n.getMonth() >= 3 ? n.getFullYear() : n.getFullYear() - 1}-04-01`;
  })();
  const [from, setFrom] = useState(fyStart < booksStart ? booksStart : fyStart);
  const [to, setTo] = useState(today());
  const needsRange = report === "profit-loss" || report === "gst";
  const query = needsRange ? { from, to } : { asOf: to };
  const data = useQuery({
    queryKey: ["book", id, "report", report, from, to],
    queryFn: () => api<Record<string, unknown>>(`/api/businesses/${id}/reports/${report}`, { query }),
  });
  const csvUrl = `/api/businesses/${id}/reports/${report}?${new URLSearchParams({ ...(needsRange ? { from, to } : { asOf: to }), format: "csv" })}`;

  return (
    <div className="space-y-4">
      <Card className="p-3">
        <div className="grid gap-3 sm:grid-cols-4">
          <Select
            aria-label={trl("Report")}
            value={report}
            onValueChange={(v) => setReport(v as ReportKey)}
            options={[
              { value: "profit-loss", label: "Profit and loss" },
              { value: "balance-sheet", label: "Balance sheet" },
              { value: "trial-balance", label: "Trial balance" },
              { value: "gst", label: "GST summary" },
              { value: "receivables", label: "Who owes you (ageing)" },
            ]}
          />
          {needsRange ? (
            <Input
              aria-label={trl("From date")}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          ) : (
            <div className="hidden sm:block" />
          )}
          <Input
            aria-label={needsRange ? "To date" : "As of date"}
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          {report !== "receivables" ? (
            <Button
              variant="secondary"
              onClick={() =>
                void download(csvUrl, `${report}.csv`).catch((e) => toast.error(errorMessage(e)))
              }
            >
              <Download aria-hidden="true" /> Export CSV
            </Button>
          ) : null}
        </div>
      </Card>
      <Card>
        <CardBody className="pt-4">
          {data.isPending ? (
            <Skeleton className="h-40" />
          ) : (
            <ReportView report={report} data={data.data ?? {}} currency={currency} />
          )}
        </CardBody>
      </Card>
    </div>
  );
}

type Row = {
  code?: string;
  name?: string;
  amountMinor?: string;
  debitMinor?: string;
  creditMinor?: string;
  party?: string;
  totalMinor?: string;
  currentMinor?: string;
  days1to30Minor?: string;
  days31to60Minor?: string;
  over60Minor?: string;
  rateBp?: number;
  taxableMinor?: string;
  taxMinor?: string;
};

function ReportView({
  report,
  data,
  currency,
}: {
  report: ReportKey;
  data: Record<string, unknown>;
  currency: string;
}) {
  const M = (v?: string) => <span className="tnum">{fmt(v ?? "0", currency)}</span>;
  const th = "py-2 pr-3 text-xs font-medium uppercase tracking-wide text-muted-foreground";
  const block = (title: string, rows: Row[], total?: string, totalLabel = "Total") => (
    <section className="mb-6">
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <table className="w-full text-sm">
        <caption className="sr-only">{title}</caption>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="py-2 text-muted-foreground">{trl("Nothing here yet")}</td>
            </tr>
          ) : null}
          {rows.map((r) => (
            <tr key={`${r.code}${r.name}`} className="border-b border-border/60">
              <td className="tnum w-20 py-1.5 text-muted-foreground">{r.code}</td>
              <td className="py-1.5">{r.name}</td>
              <td className="py-1.5 text-right">{M(r.amountMinor)}</td>
            </tr>
          ))}
          {total !== undefined ? (
            <tr className="font-semibold">
              <td />
              <td className="py-2">{totalLabel}</td>
              <td className="py-2 text-right">{M(total)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </section>
  );

  if (report === "profit-loss") {
    const d = data as {
      income: Row[];
      expense: Row[];
      totalIncomeMinor: string;
      totalExpenseMinor: string;
      netMinor: string;
    };
    return (
      <div>
        {block("Income", d.income ?? [], d.totalIncomeMinor, "Total income")}
        {block("Expenses", d.expense ?? [], d.totalExpenseMinor, "Total expenses")}
        <p className="flex justify-between border-t border-border pt-3 text-base font-semibold">
          <span>{BigInt(d.netMinor ?? "0") >= 0n ? "Net profit" : "Net loss"}</span>
          <MoneyText minor={d.netMinor ?? "0"} currency={currency} className="font-semibold" />
        </p>
      </div>
    );
  }
  if (report === "balance-sheet") {
    const d = data as {
      assets: Row[];
      liabilities: Row[];
      equity: Row[];
      currentEarningsMinor: string;
      totalAssetsMinor: string;
      totalLiabilitiesAndEquityMinor: string;
      balanced: boolean;
    };
    return (
      <div>
        {block("Assets", d.assets ?? [], d.totalAssetsMinor, "Total assets")}
        {block("Liabilities", d.liabilities ?? [])}
        {block(
          "Equity",
          [
            ...(d.equity ?? []),
            { code: "", name: "Profit for the period to date", amountMinor: d.currentEarningsMinor },
          ],
          d.totalLiabilitiesAndEquityMinor,
          "Total liabilities and equity",
        )}
        <Badge tone={d.balanced ? "success" : "danger"}>{d.balanced ? "Balanced" : "Does not balance"}</Badge>
      </div>
    );
  }
  if (report === "trial-balance") {
    const d = data as { lines: Row[]; totalDebitMinor: string; totalCreditMinor: string; balanced: boolean };
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <caption className="sr-only">{trl("Trial balance")}</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className={th}>
                {trl("Code")}
              </th>
              <th scope="col" className={th}>
                {trl("Account")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {trl("Debit")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {trl("Credit")}
              </th>
            </tr>
          </thead>
          <tbody>
            {(d.lines ?? [])
              .filter((l) => l.debitMinor !== "0" || l.creditMinor !== "0")
              .map((l) => (
                <tr key={l.code} className="border-b border-border/60">
                  <td className="tnum py-1.5 pr-3 text-muted-foreground">{l.code}</td>
                  <td className="py-1.5 pr-3">{l.name}</td>
                  <td className="py-1.5 pr-3 text-right">{l.debitMinor !== "0" ? M(l.debitMinor) : ""}</td>
                  <td className="py-1.5 text-right">{l.creditMinor !== "0" ? M(l.creditMinor) : ""}</td>
                </tr>
              ))}
            <tr className="font-semibold">
              <td />
              <td className="py-2">{trl("Totals")}</td>
              <td className="py-2 pr-3 text-right">{M(d.totalDebitMinor)}</td>
              <td className="py-2 text-right">{M(d.totalCreditMinor)}</td>
            </tr>
          </tbody>
        </table>
        <div className="mt-3">
          <Badge tone={d.balanced ? "success" : "danger"}>
            {d.balanced ? "Debits equal credits" : "Does not balance"}
          </Badge>
        </div>
      </div>
    );
  }
  if (report === "gst") {
    const d = data as {
      output: Row[];
      input: Row[];
      outputTaxMinor: string;
      inputTaxMinor: string;
      netPayableMinor: string;
    };
    const tbl = (title: string, rows: Row[], total: string) => (
      <section className="mb-6">
        <h3 className="mb-1 text-sm font-semibold">{title}</h3>
        <table className="w-full text-sm">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className={th}>
                {trl("Rate")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {trl("Taxable value")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {trl("Tax")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={3} className="py-2 text-muted-foreground">
                  {trl("None in this period")}
                </td>
              </tr>
            ) : null}
            {rows.map((r) => (
              <tr key={r.rateBp} className="border-b border-border/60">
                <td className="py-1.5">{(r.rateBp ?? 0) / 100}%</td>
                <td className="py-1.5 text-right">{M(r.taxableMinor)}</td>
                <td className="py-1.5 text-right">{M(r.taxMinor)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className="py-2">{trl("Total tax")}</td>
              <td />
              <td className="py-2 text-right">{M(total)}</td>
            </tr>
          </tbody>
        </table>
      </section>
    );
    const net = BigInt(d.netPayableMinor ?? "0");
    return (
      <div>
        {tbl("Output tax (on your sales)", d.output ?? [], d.outputTaxMinor)}
        {tbl("Input tax credit (on your purchases)", d.input ?? [], d.inputTaxMinor)}
        <p className="flex justify-between border-t border-border pt-3 text-base font-semibold">
          <span>{net >= 0n ? "GST payable" : "GST credit to carry forward"}</span>
          <span className="tnum">{fmt(net < 0n ? -net : net, currency)}</span>
        </p>
      </div>
    );
  }
  const d = data as { rows: Row[] };
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <caption className="sr-only">{trl("Customers who owe you, by how late")}</caption>
        <thead>
          <tr className="border-b border-border text-left">
            <th scope="col" className={th}>
              {trl("Customer")}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {trl("Not due")}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {trl("1–30 days")}
            </th>
            <th scope="col" className={`${th} text-right`}>
              31–60
            </th>
            <th scope="col" className={`${th} text-right`}>
              60+
            </th>
            <th scope="col" className={`${th} text-right`}>
              {trl("Total")}
            </th>
          </tr>
        </thead>
        <tbody>
          {(d.rows ?? []).length === 0 ? (
            <tr>
              <td colSpan={6} className="py-4 text-center text-muted-foreground">
                {trl("Nobody owes you anything right now.")}
              </td>
            </tr>
          ) : null}
          {(d.rows ?? []).map((r) => (
            <tr key={r.party} className="border-b border-border/60">
              <td className="py-1.5 pr-3">{r.party}</td>
              <td className="py-1.5 pr-3 text-right">{M(r.currentMinor)}</td>
              <td className="py-1.5 pr-3 text-right">{M(r.days1to30Minor)}</td>
              <td className="py-1.5 pr-3 text-right">{M(r.days31to60Minor)}</td>
              <td className="py-1.5 pr-3 text-right">{M(r.over60Minor)}</td>
              <td className="py-1.5 text-right font-medium">{M(r.totalMinor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ journal
interface Entry {
  id: string;
  no: number;
  date: string;
  memo: string;
  sourceType: string;
  reversesId: string | null;
  lines: { account: string; debit: string; credit: string }[];
}

function JournalTab({ id, currency, isAdmin }: { id: string; currency: string; isAdmin: boolean }) {
  const list = useBook<{ entries: Entry[] }>(id, "journal", "journal");
  const accounts = useBook<{ accounts: LedgerAccount[] }>(id, "accounts", "accounts");
  const qc = useQueryClient();
  const [posting, setPosting] = useState(false);
  const [date, setDate] = useState(today());
  const [memo, setMemo] = useState("");
  const [rows, setRows] = useState<{ accountId: string; debit: bigint | null; credit: bigint | null }[]>([
    { accountId: "", debit: null, credit: null },
    { accountId: "", debit: null, credit: null },
  ]);
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/businesses/${id}/journal`, { method: "POST", body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["book", id] });
      setPosting(false);
      setMemo("");
      toast.success("Posted");
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const dr = rows.reduce((s, r) => s + (r.debit ?? 0n), 0n);
  const cr = rows.reduce((s, r) => s + (r.credit ?? 0n), 0n);
  const opts = (accounts.data?.accounts ?? []).map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }));

  return (
    <>
      <div className="mb-4 flex justify-end">
        {isAdmin ? (
          <Button variant="primary" onClick={() => setPosting(true)}>
            <Plus aria-hidden="true" /> Manual journal entry
          </Button>
        ) : null}
      </div>
      <Card>
        {(list.data?.entries ?? []).length === 0 ? (
          <EmptyState
            icon={<FileText />}
            title={trl("No entries yet")}
            description={trl("Every invoice, bill and payment appears here as a balanced entry.")}
          />
        ) : (
          <ul className="divide-y divide-border">
            {(list.data?.entries ?? []).map((e) => (
              <li key={e.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">
                    #{e.no} · {e.memo}
                  </span>
                  <span className="text-muted-foreground">
                    {dateLabel(e.date)} <Badge className="ml-1">{e.sourceType}</Badge>
                  </span>
                </div>
                <table className="mt-2 w-full text-sm">
                  <caption className="sr-only">Entry {e.no} lines</caption>
                  <tbody>
                    {e.lines.map((l, i) => (
                      <tr key={i}>
                        <td className={`py-0.5 ${BigInt(l.credit) > 0n ? "pl-8" : ""}`}>{l.account}</td>
                        <td className="tnum py-0.5 text-right">
                          {BigInt(l.debit) > 0n ? fmt(l.debit, currency) : ""}
                        </td>
                        <td className="tnum py-0.5 text-right">
                          {BigInt(l.credit) > 0n ? fmt(l.credit, currency) : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Dialog open={posting} onOpenChange={setPosting}>
        <DialogContent
          title={trl("Manual journal entry")}
          description={trl("For adjustments that no invoice or payment covers. Debits must equal credits.")}
          side="right"
          className="max-w-2xl"
        >
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!memo.trim()) return setError("Say what this entry is for");
              if (dr === 0n || dr !== cr) return setError("Debits and credits must be equal and above zero");
              if (rows.some((r) => (r.debit || r.credit) && !r.accountId))
                return setError("Choose an account for every line");
              setError(undefined);
              save.mutate({
                date,
                memo: memo.trim(),
                lines: rows
                  .filter((r) => r.accountId && (r.debit || r.credit))
                  .map((r) => ({
                    accountId: r.accountId,
                    debitMinor: (r.debit ?? 0n).toString(),
                    creditMinor: (r.credit ?? 0n).toString(),
                  })),
              });
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={trl("Date")} required>
                {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
              </Field>
              <Field label={trl("Memo")} required>
                {(p) => (
                  <Input {...p} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={300} />
                )}
              </Field>
            </div>
            <fieldset className="space-y-2">
              <legend className="sr-only">{trl("Lines")}</legend>
              {rows.map((r, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <Select
                      aria-label={`Line ${i + 1} account`}
                      value={r.accountId}
                      onValueChange={(v) =>
                        setRows((rs) => rs.map((x, k) => (k === i ? { ...x, accountId: v } : x)))
                      }
                      options={opts}
                      placeholder={trl("Account")}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <MoneyInput
                      aria-label={`Line ${i + 1} debit`}
                      placeholder={trl("Debit")}
                      valueMinor={r.debit}
                      currency={currency}
                      onChange={(v) =>
                        setRows((rs) =>
                          rs.map((x, k) => (k === i ? { ...x, debit: v, credit: v ? null : x.credit } : x)),
                        )
                      }
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <MoneyInput
                      aria-label={`Line ${i + 1} credit`}
                      placeholder={trl("Credit")}
                      valueMinor={r.credit}
                      currency={currency}
                      onChange={(v) =>
                        setRows((rs) =>
                          rs.map((x, k) => (k === i ? { ...x, credit: v, debit: v ? null : x.debit } : x)),
                        )
                      }
                    />
                  </div>
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setRows((rs) => [...rs, { accountId: "", debit: null, credit: null }])}
              >
                <Plus aria-hidden="true" /> Add a line
              </Button>
            </fieldset>
            <p className="text-sm" aria-live="polite">
              Debits <strong className="tnum">{fmt(dr, currency)}</strong> · Credits{" "}
              <strong className="tnum">{fmt(cr, currency)}</strong>{" "}
              <Badge tone={dr === cr && dr > 0n ? "success" : "warning"}>
                {dr === cr && dr > 0n
                  ? "Balanced"
                  : `Difference ${fmt(dr > cr ? dr - cr : cr - dr, currency)}`}
              </Badge>
            </p>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Cancel")}</Button>
              </DialogClose>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {trl("Post entry")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ------------------------------------------------------------------ settings
function SettingsTab({
  biz,
}: {
  biz: { id: string; name: string; gstin: string; lockThrough: string | null; booksStart: string };
}) {
  const qc = useQueryClient();
  const [lock, setLock] = useState(biz.lockThrough ?? "");
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/businesses/${biz.id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["businesses"] });
      toast.success("Saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader
          title={trl("Close the books")}
          description={trl("Nothing can be posted on or before this date. Use it after your accountant signs off a period.")}
        />
        <CardBody>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ lockThrough: lock || null });
            }}
          >
            <Field label={trl("Closed through")}>
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  min={biz.booksStart}
                  value={lock}
                  onChange={(e) => setLock(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" variant="primary" loading={save.isPending}>
              <Lock aria-hidden="true" /> Save
            </Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
