import { DEFAULT_CURRENCY } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, ExternalLink, MoreHorizontal, Plus, Repeat, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { BillsCalendar, IncomePlan } from "@/components/BillsViews";
import { PendingMoney } from "@/components/ledger/FundsAndPending";
import { MoneyInput } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel, fmt } from "@/lib/money";
import { errorMessage, invalidateMoney, useAccounts, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
type State = "upcoming" | "due" | "overdue" | "paid" | "skipped" | "missed";
interface BillItem {
  id: string;
  seriesId: string;
  name: string;
  kind: string;
  currency: string;
  dueOn: string;
  state: State;
  snoozedUntil: string | null;
  expectedMinor: string;
  paidMinor: string;
  autopay: boolean;
  paymentUrl: string;
  suggestion: { allocationId: string; transactionId: string | null } | null;
}
interface Series {
  id: string;
  name: string;
  kind: string;
  status: string;
  currency: string;
  amountMinor: string;
  amountStrategy: string;
  frequency: string;
  dayOfMonth: number | null;
  weekday: number | null;
  nextDue: string | null;
  lastPaid: string | null;
  monthlyEquivalentMinor: string;
  accountId: string | null;
  payee: string;
}
interface Summary {
  currency: string;
  overdueCount: number;
  overdueMinor: string;
  dueSoonCount: number;
  dueSoonMinor: string;
  monthlyCommitmentMinor: string;
  suggestedSeries: number;
  suggestedMatches: number;
}

const FREQ_LABEL: Record<string, string> = {
  weekly: "Every week",
  biweekly: "Every two weeks",
  semimonthly: "Twice a month",
  monthly: "Every month",
  quarterly: "Every three months",
  semiannual: "Every six months",
  annual: "Every year",
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const STATE_BADGE: Record<
  State,
  { text: string; tone: "success" | "warning" | "danger" | "neutral" | "primary" }
> = {
  upcoming: { text: "Upcoming", tone: "neutral" },
  due: { text: "Due soon", tone: "warning" },
  overdue: { text: "Overdue", tone: "danger" },
  paid: { text: "Paid", tone: "success" },
  skipped: { text: "Skipped", tone: "neutral" },
  missed: { text: "Missed", tone: "danger" },
};

export function BillsPage() {
  const qc = useQueryClient();
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab") ?? "due";
  const tab = ["due", "calendar", "plan", "pending", "all"].includes(tabParam) ? tabParam : "due";
  const canWrite = me.data?.user.role !== "viewer";
  const summary = useQuery({
    queryKey: ["bills", "summary"],
    queryFn: () => api<Summary>("/api/recurring/summary"),
  });
  const feed = useQuery({
    queryKey: ["bills", "feed"],
    queryFn: () => api<{ items: BillItem[]; today: string }>("/api/recurring/bills"),
  });
  const all = useQuery({
    queryKey: ["bills", "series"],
    queryFn: async () => (await api<{ series: Series[] }>("/api/recurring")).series,
  });
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Series | null>(null);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["bills"] });
    await invalidateMoney(qc);
  };
  const run = useMutation({
    mutationFn: () => api("/api/recurring/run", { method: "POST", body: {} }),
    onSuccess: refresh,
  });
  // opening the page brings due dates and matches up to date with the latest transactions
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per visit
  useEffect(() => {
    if (canWrite) run.mutate();
  }, [canWrite]);

  const act = useMutation({
    mutationFn: ({ url, body }: { url: string; body?: object }) =>
      api(url, { method: "POST", body: body ?? {} }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const detect = useMutation({
    mutationFn: () => api<{ added: number }>("/api/recurring/detect", { method: "POST", body: {} }),
    onSuccess: async (r) => {
      await refresh();
      toast.success(
        r.added === 0 ? "Nothing new found" : `Found ${r.added} repeating payment${r.added === 1 ? "" : "s"}`,
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/recurring/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const items = feed.data?.items ?? [];
  const open = items.filter((i) => i.state === "overdue" || i.state === "due" || i.state === "upcoming");
  const overdue = open.filter((i) => i.state === "overdue");
  const soon = open.filter((i) => i.state === "due");
  const later = open.filter((i) => i.state === "upcoming");
  const closed = items
    .filter((i) => i.state === "paid" || i.state === "skipped" || i.state === "missed")
    .slice(-12)
    .reverse();
  const suggestedSeries = (all.data ?? []).filter((s) => s.status === "suggested");
  const sum = summary.data;

  return (
    <>
      <PageHeader
        title={trl("Bills and subscriptions")}
        description={trl("What repeats, when it is due, and whether it has been paid.")}
        actions={
          canWrite ? (
            <>
              <Button variant="secondary" loading={detect.isPending} onClick={() => detect.mutate()}>
                <Sparkles aria-hidden="true" /> Find repeating payments
              </Button>
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" /> Add one
              </Button>
            </>
          ) : null
        }
      />

      {sum ? (
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card className="p-4">
            <p className="text-sm text-muted-foreground">{trl("Overdue")}</p>
            <p className={`tnum mt-1 text-xl font-semibold ${sum.overdueCount > 0 ? "text-danger" : ""}`}>
              {sum.overdueCount === 0 ? "Nothing" : fmt(BigInt(sum.overdueMinor), sum.currency)}
            </p>
            {sum.overdueCount > 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {sum.overdueCount} bill{sum.overdueCount === 1 ? "" : "s"}
              </p>
            ) : null}
          </Card>
          <Card className="p-4">
            <p className="text-sm text-muted-foreground">{trl("Due in the next 7 days")}</p>
            <p className="tnum mt-1 text-xl font-semibold">
              {sum.dueSoonCount === 0 ? "Nothing" : fmt(BigInt(sum.dueSoonMinor), sum.currency)}
            </p>
            {sum.dueSoonCount > 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {sum.dueSoonCount} bill{sum.dueSoonCount === 1 ? "" : "s"}
              </p>
            ) : null}
          </Card>
          <Card className="p-4">
            <p className="text-sm text-muted-foreground">{trl("Fixed costs per month")}</p>
            <p className="tnum mt-1 text-xl font-semibold">
              {fmt(BigInt(sum.monthlyCommitmentMinor), sum.currency)}
            </p>
          </Card>
        </div>
      ) : null}

      {suggestedSeries.length > 0 ? (
        <Card className="mb-5">
          <CardHeader
            title={trl("Found in your history")}
            description={trl("These look like they repeat. Add the ones that are right.")}
          />
          <CardBody>
            <ul className="divide-y divide-border">
              {suggestedSeries.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{s.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {FREQ_LABEL[s.frequency] ?? s.frequency} · about{" "}
                      {fmt(BigInt(s.amountMinor), s.currency)}
                    </span>
                  </span>
                  {canWrite ? (
                    <span className="flex gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => act.mutate({ url: `/api/recurring/${s.id}/accept` })}
                      >
                        {trl("Track it")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => act.mutate({ url: `/api/recurring/${s.id}/dismiss` })}
                      >
                        {trl("Not this")}
                      </Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      <Tabs value={tab} onValueChange={(v) => setParams(v === "due" ? {} : { tab: v }, { replace: true })}>
        <TabsList aria-label={trl("Bills views")}>
          <TabsTrigger value="due">{trl("Due dates")}</TabsTrigger>
          <TabsTrigger value="calendar">{trl("Calendar")}</TabsTrigger>
          <TabsTrigger value="plan">{trl("Income plan")}</TabsTrigger>
          <TabsTrigger value="pending">{trl("Owed to and by you")}</TabsTrigger>
          <TabsTrigger value="all">{trl("All recurring")}</TabsTrigger>
        </TabsList>

        <TabsContent value="due" className="mt-5 space-y-6 outline-none">
          {feed.isPending ? (
            <Skeleton className="h-40" />
          ) : items.length === 0 ? (
            <Card>
              <EmptyState
                icon={<CalendarClock />}
                title={trl("Nothing is being tracked yet")}
                description={trl("Add a bill or subscription, or let the app look for repeating payments in your history.")}
                action={
                  canWrite ? (
                    <Button variant="primary" onClick={() => setCreating(true)}>
                      <Plus aria-hidden="true" /> Add a bill
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <>
              <Group
                title={trl("Overdue")}
                items={overdue}
                canWrite={canWrite}
                act={(url, body) => act.mutate({ url, body })}
              />
              <Group
                title={trl("Due this week")}
                items={soon}
                canWrite={canWrite}
                act={(url, body) => act.mutate({ url, body })}
              />
              <Group
                title={trl("Coming up")}
                items={later}
                canWrite={canWrite}
                act={(url, body) => act.mutate({ url, body })}
              />
              <Group
                title={trl("Recently closed")}
                items={closed}
                canWrite={canWrite}
                act={(url, body) => act.mutate({ url, body })}
              />
            </>
          )}
        </TabsContent>

        <TabsContent value="calendar" className="mt-5 outline-none">
          <BillsCalendar />
        </TabsContent>

        <TabsContent value="pending" className="mt-5 outline-none">
          <PendingMoney />
        </TabsContent>

        <TabsContent value="plan" className="mt-5 outline-none">
          <IncomePlan series={all.data ?? []} />
        </TabsContent>

        <TabsContent value="all" className="mt-5 outline-none">
          <Card>
            {(all.data ?? []).filter((s) => s.status !== "suggested").length === 0 ? (
              <EmptyState
                icon={<Repeat />}
                title={trl("No recurring payments")}
                description={trl("They appear here once you add them.")}
              />
            ) : (
              <ul className="divide-y divide-border">
                {(all.data ?? [])
                  .filter((s) => s.status !== "suggested")
                  .map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 truncate text-sm font-medium">
                          {s.name}
                          {s.status !== "active" ? <Badge>{s.status}</Badge> : null}
                          <Badge tone="primary">{s.kind}</Badge>
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {FREQ_LABEL[s.frequency] ?? s.frequency}
                          {s.frequency === "monthly" && s.dayOfMonth
                            ? ` on day ${s.dayOfMonth === -1 ? "last" : s.dayOfMonth}`
                            : ""}
                          {s.weekday !== null && (s.frequency === "weekly" || s.frequency === "biweekly")
                            ? ` on ${WEEKDAYS[s.weekday]}`
                            : ""}
                          {s.nextDue ? ` · next ${dateLabel(s.nextDue)}` : ""}
                        </span>
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="tnum text-sm font-medium">
                          {fmt(BigInt(s.amountMinor), s.currency)}
                        </span>
                        {canWrite ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button size="icon" variant="ghost" aria-label={`Actions for ${s.name}`}>
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent>
                              {s.status === "active" ? (
                                <DropdownMenuItem
                                  onSelect={() => act.mutate({ url: `/api/recurring/${s.id}/pause` })}
                                >
                                  {trl("Pause")}
                                </DropdownMenuItem>
                              ) : null}
                              {s.status === "paused" ? (
                                <DropdownMenuItem
                                  onSelect={() => act.mutate({ url: `/api/recurring/${s.id}/resume` })}
                                >
                                  {trl("Resume")}
                                </DropdownMenuItem>
                              ) : null}
                              {s.status === "active" || s.status === "paused" ? (
                                <DropdownMenuItem
                                  onSelect={() => act.mutate({ url: `/api/recurring/${s.id}/cancel` })}
                                >
                                  {trl("Mark as cancelled")}
                                </DropdownMenuItem>
                              ) : null}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem danger onSelect={() => setDeleting(s)}>
                                {trl("Delete")}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent title={trl("Add a bill or subscription")} side="right">
          <SeriesForm
            onDone={() => {
              setCreating(false);
              void refresh();
            }}
          />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? ""}?`}
        description={trl("Its due dates and matches are removed. Your transactions are not touched.")}
        confirmLabel="Delete"
        loading={del.isPending}
        onConfirm={() => deleting && del.mutate(deleting.id)}
      />
    </>
  );
}

function Group({
  title,
  items,
  canWrite,
  act,
}: {
  title: string;
  items: BillItem[];
  canWrite: boolean;
  act: (url: string, body?: object) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      <Card>
        <ul className="divide-y divide-border">
          {items.map((i) => {
            const st = STATE_BADGE[i.state];
            const closed = i.state === "paid" || i.state === "skipped" || i.state === "missed";
            return (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="truncate">{i.name}</span>
                    <Badge tone={st.tone}>{st.text}</Badge>
                    {i.autopay ? <Badge>{trl("Autopay")}</Badge> : null}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {dateLabel(i.dueOn)}
                    {i.snoozedUntil ? ` · reminded again ${dateLabel(i.snoozedUntil)}` : ""}
                  </span>
                  {i.suggestion && canWrite ? (
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-muted-foreground">{trl("A transaction looks like this payment.")}</span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          act(`/api/recurring/allocations/${i.suggestion?.allocationId}/confirm`)
                        }
                      >
                        <Check aria-hidden="true" /> Yes, that is it
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => act(`/api/recurring/allocations/${i.suggestion?.allocationId}/reject`)}
                      >
                        {trl("No")}
                      </Button>
                    </span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2">
                  <span className="tnum text-sm font-medium">
                    {fmt(
                      BigInt(i.state === "paid" && i.paidMinor !== "0" ? i.paidMinor : i.expectedMinor),
                      i.currency,
                    )}
                  </span>
                  {i.paymentUrl && !closed ? (
                    <Button
                      asChild
                      size="icon"
                      variant="ghost"
                      aria-label={`Open payment page for ${i.name}`}
                    >
                      <a href={i.paymentUrl} target="_blank" rel="noopener noreferrer">
                        <ExternalLink />
                      </a>
                    </Button>
                  ) : null}
                  {canWrite ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Actions for ${i.name}, due ${dateLabel(i.dueOn)}`}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        {!closed ? (
                          <>
                            <DropdownMenuItem onSelect={() => act(`/api/recurring/occurrences/${i.id}/pay`)}>
                              {trl("Mark as paid")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => {
                                const d = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("en-CA");
                                act(`/api/recurring/occurrences/${i.id}/snooze`, {
                                  until: d < i.dueOn ? i.dueOn : d,
                                });
                              }}
                            >
                              {trl("Remind me in 3 days")}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => act(`/api/recurring/occurrences/${i.id}/skip`)}>
                              {trl("Skip this one")}
                            </DropdownMenuItem>
                          </>
                        ) : (
                          <DropdownMenuItem onSelect={() => act(`/api/recurring/occurrences/${i.id}/reopen`)}>
                            {trl("Reopen")}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

// ------------------------------------------------------------------ add form
function SeriesForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const accounts = useAccounts();
  const home = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const [name, setName] = useState("");
  const [kind, setKind] = useState("bill");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [frequency, setFrequency] = useState("monthly");
  const [day, setDay] = useState(String(new Date().getDate()));
  const [weekday, setWeekday] = useState(String(new Date().getDay()));
  const [anchor, setAnchor] = useState(new Date().toLocaleDateString("en-CA"));
  const [accountId, setAccountId] = useState("");
  const [payee, setPayee] = useState("");
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api("/api/recurring", { method: "POST", body }),
    onSuccess: () => {
      toast.success("Added");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const needsDay = ["monthly", "quarterly", "semiannual", "annual"].includes(frequency);
  const needsWeekday = frequency === "weekly";
  const needsAnchor = ["biweekly", "quarterly", "semiannual"].includes(frequency);

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Give it a name");
        if (!amount || amount <= 0n) return setError("Enter the usual amount");
        const body: Record<string, unknown> = {
          name: name.trim(),
          kind,
          amountMinor: amount.toString(),
          frequency,
          accountId: accountId || null,
          payee: payee || name.trim(),
          currency: accounts.data?.find((a) => a.id === accountId)?.currency ?? home,
        };
        if (needsDay) body.dayOfMonth = Number(day);
        if (needsWeekday) body.weekday = Number(weekday);
        if (needsAnchor) body.anchorDate = anchor;
        if (frequency === "annual") body.monthOfYear = Number(anchor.slice(5, 7));
        setError(undefined);
        save.mutate(body);
      }}
    >
      <Field label={trl("Name")} required error={error}>
        {(p) => (
          <Input
            {...p}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            autoFocus
            placeholder={trl("Netflix, Electricity, Rent")}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trl("Type")}>
          {(p) => (
            <Select
              {...p}
              value={kind}
              onValueChange={setKind}
              options={[
                { value: "bill", label: "Bill" },
                { value: "subscription", label: "Subscription" },
                { value: "installment", label: "Instalment / EMI" },
                { value: "income", label: "Regular income" },
              ]}
            />
          )}
        </Field>
        <Field label={trl("Usual amount")} required>
          {(p) => <MoneyInput {...p} valueMinor={amount} currency={home} onChange={setAmount} />}
        </Field>
      </div>
      <Field label={trl("How often")}>
        {(p) => (
          <Select
            {...p}
            value={frequency}
            onValueChange={setFrequency}
            options={Object.entries(FREQ_LABEL).map(([value, label]) => ({ value, label }))}
          />
        )}
      </Field>
      {needsDay ? (
        <Field label={trl("Day of the month")} help="Use 31 for the last day.">
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={day}
              onChange={(e) => setDay(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </Field>
      ) : null}
      {needsWeekday ? (
        <Field label={trl("Day of the week")}>
          {(p) => (
            <Select
              {...p}
              value={weekday}
              onValueChange={setWeekday}
              options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))}
            />
          )}
        </Field>
      ) : null}
      {needsAnchor || frequency === "annual" ? (
        <Field label={frequency === "annual" ? "A date it falls on" : "A date it was last due"}>
          {(p) => <Input {...p} type="date" value={anchor} onChange={(e) => setAnchor(e.target.value)} />}
        </Field>
      ) : null}
      <Field label={trl("Paid from")} help="Optional. Helps match the right transaction.">
        {(p) => (
          <Select
            {...p}
            value={accountId}
            onValueChange={setAccountId}
            options={(accounts.data ?? [])
              .filter((a) => !a.archived)
              .map((a) => ({ value: a.id, label: a.name }))}
            allowEmpty
            emptyLabel={trl("Any account")}
            placeholder={trl("Any account")}
          />
        )}
      </Field>
      <Field label={trl("How it appears in your statement")} help="Optional, such as NETFLIX. Defaults to the name.">
        {(p) => <Input {...p} value={payee} onChange={(e) => setPayee(e.target.value)} maxLength={200} />}
      </Field>
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Add")}
        </Button>
      </div>
    </form>
  );
}
