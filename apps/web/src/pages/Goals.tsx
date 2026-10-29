import { DEFAULT_CURRENCY } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, MoreHorizontal, Pause, Play, Plus, Target } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { GoalPots } from "@/components/goals/GoalPots";
import { MoneyInput } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import {
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ProgressBar,
} from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel, fmt } from "@/lib/money";
import { errorMessage, useAccounts, useMe } from "@/lib/queries";
import type { Account } from "@/lib/types";

import { trl } from "@/lib/i18n";
interface Goal {
  id: string;
  name: string;
  kind: "one_off" | "maintained";
  state: "active" | "paused" | "completed" | "archived";
  currency: string;
  targetMinor: string;
  targetDate: string | null;
  targetMode: "fixed" | "months_of_expenses";
  targetMonths: number | null;
  consumedMinor: string;
  color: string;
  notes: string;
  accounts: { accountId: string; name: string; allocatedMinor: string | null; backingMinor: string }[];
  backingMinor: string;
  progressMinor: string;
  remainingMinor: string;
  percent: number;
  requiredMonthlyMinor: string | null;
  paceMinor: string;
  status: "reached" | "no_target_date" | "on_track" | "behind" | "funded" | "depleted";
  openPledges: { id: string; accountId: string; kind: string; amountMinor: string; expiresAt: string }[];
}
interface GoalsResponse {
  goals: Goal[];
  summary: { activeCount: number; behindCount: number; setAsideMinor: string; currency: string };
}

const STATUS_LABEL: Record<
  Goal["status"],
  { text: string; tone: "success" | "warning" | "danger" | "neutral" | "primary" }
> = {
  reached: { text: "Reached", tone: "success" },
  on_track: { text: "On track", tone: "success" },
  behind: { text: "Behind", tone: "warning" },
  no_target_date: { text: "No date set", tone: "neutral" },
  funded: { text: "Fully funded", tone: "success" },
  depleted: { text: "Below target", tone: "warning" },
};

export function GoalsPage() {
  const qc = useQueryClient();
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const data = useQuery({ queryKey: ["goals"], queryFn: () => api<GoalsResponse>("/api/goals") });
  const [editing, setEditing] = useState<Goal | "new" | null>(null);
  const [pledging, setPledging] = useState<Goal | null>(null);
  const [spending, setSpending] = useState<Goal | null>(null);
  const [deleting, setDeleting] = useState<Goal | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ["goals"] });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      api(`/api/goals/${id}/${action}`, { method: "POST", body: {} }),
    onSuccess: async () => {
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/goals/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
      toast.success("Goal deleted");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const goals = data.data?.goals ?? [];
  const live = goals.filter((g) => g.state === "active" || g.state === "paused");
  const done = goals.filter((g) => g.state === "completed" || g.state === "archived");
  const s = data.data?.summary;

  return (
    <>
      <PageHeader
        title={trl("Goals")}
        description={trl("Money you are setting aside for something, and whether you are on pace.")}
        actions={
          canWrite ? (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" /> New goal
            </Button>
          ) : null
        }
      />

      {data.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2" role="status" aria-label={trl("Loading goals")}>
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : goals.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Target />}
            title={trl("No goals yet")}
            description={trl("Pick something you are saving for, choose which account holds the money, and the app tracks how close you are.")}
            action={
              canWrite ? (
                <Button variant="primary" onClick={() => setEditing("new")}>
                  <Plus aria-hidden="true" /> Create your first goal
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          {s ? (
            <div className="mb-5 grid grid-cols-3 gap-3">
              <Card className="p-4">
                <p className="text-sm text-muted-foreground">{trl("Set aside")}</p>
                <p className="tnum mt-1 text-xl font-semibold">{fmt(BigInt(s.setAsideMinor), s.currency)}</p>
              </Card>
              <Card className="p-4">
                <p className="text-sm text-muted-foreground">{trl("Active goals")}</p>
                <p className="tnum mt-1 text-xl font-semibold">{s.activeCount}</p>
              </Card>
              <Card className="p-4">
                <p className="text-sm text-muted-foreground">{trl("Behind pace")}</p>
                <p className="tnum mt-1 text-xl font-semibold">{s.behindCount}</p>
              </Card>
            </div>
          ) : null}
          <ul className="grid gap-4 md:grid-cols-2">
            {live.map((g) => (
              <GoalCard
                key={g.id}
                goal={g}
                canWrite={canWrite}
                onEdit={() => setEditing(g)}
                onPledge={() => setPledging(g)}
                onSpend={() => setSpending(g)}
                onAction={(action) => act.mutate({ id: g.id, action })}
                onDelete={() => setDeleting(g)}
              />
            ))}
          </ul>
          {done.length > 0 ? (
            <section aria-label={trl("Finished goals")} className="mt-8">
              <h2 className="mb-3 text-sm font-medium text-muted-foreground">{trl("Completed and archived")}</h2>
              <ul className="grid gap-4 md:grid-cols-2">
                {done.map((g) => (
                  <GoalCard
                    key={g.id}
                    goal={g}
                    canWrite={canWrite}
                    onEdit={() => setEditing(g)}
                    onPledge={() => setPledging(g)}
                    onSpend={() => setSpending(g)}
                    onAction={(action) => act.mutate({ id: g.id, action })}
                    onDelete={() => setDeleting(g)}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={editing === "new" ? "New goal" : "Edit goal"} side="right">
          {editing ? (
            <GoalForm
              initial={editing === "new" ? undefined : editing}
              onDone={() => {
                setEditing(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!pledging} onOpenChange={(o) => !o && setPledging(null)}>
        <DialogContent
          title={pledging ? `Pledge to ${pledging.name}` : ""}
          description={trl("Say what you plan to move. It settles by itself when the deposit appears.")}
          side="right"
        >
          {pledging ? (
            <PledgeForm
              goal={pledging}
              onDone={() => {
                setPledging(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!spending} onOpenChange={(o) => !o && setSpending(null)}>
        <DialogContent
          title={spending ? `Spend from ${spending.name}` : ""}
          description={trl("Use some of the saved money. It still counts towards the goal as already used.")}
          side="right"
        >
          {spending ? (
            <SpendForm
              goal={spending}
              onDone={() => {
                setSpending(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? ""}?`}
        description={trl("The goal is removed. Your accounts and transactions are not touched.")}
        confirmLabel="Delete goal"
        loading={del.isPending}
        onConfirm={() => deleting && del.mutate(deleting.id)}
      />
    </>
  );
}

function GoalCard({
  goal: g,
  canWrite,
  onEdit,
  onPledge,
  onSpend,
  onAction,
  onDelete,
}: {
  goal: Goal;
  canWrite: boolean;
  onEdit: () => void;
  onPledge: () => void;
  onSpend: () => void;
  onAction: (a: string) => void;
  onDelete: () => void;
}) {
  const released = g.state === "completed" || g.state === "archived";
  const st = STATUS_LABEL[g.status];
  const need = g.requiredMonthlyMinor ? BigInt(g.requiredMonthlyMinor) : null;
  const pace = BigInt(g.paceMinor);
  return (
    <li>
      <Card className="flex h-full flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 truncate text-base font-semibold">
              <span
                className="size-3 shrink-0 rounded-full"
                style={{ background: g.color }}
                aria-hidden="true"
              />
              <span className="truncate">{g.name}</span>
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {g.kind === "maintained"
                ? "A reserve to keep"
                : g.targetDate
                  ? `By ${dateLabel(g.targetDate)}`
                  : "No target date"}
              {g.targetMode === "months_of_expenses" && g.targetMonths
                ? ` · ${g.targetMonths} months of spending`
                : ""}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {g.state === "paused" ? (
              <Badge>{trl("Paused")}</Badge>
            ) : g.state === "archived" ? (
              <Badge>{trl("Archived")}</Badge>
            ) : g.state === "completed" ? (
              <Badge tone="success">{trl("Completed")}</Badge>
            ) : (
              <Badge tone={st.tone}>{st.text}</Badge>
            )}
            {canWrite ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" aria-label={`Actions for ${g.name}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onSelect={onEdit}>{trl("Edit")}</DropdownMenuItem>
                  {g.state === "active" ? (
                    <DropdownMenuItem onSelect={onPledge}>{trl("Pledge an amount")}</DropdownMenuItem>
                  ) : null}
                  {g.state === "active" && g.kind === "one_off" ? (
                    <DropdownMenuItem onSelect={onSpend}>{trl("Spend from this goal")}</DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  {g.state === "active" ? (
                    <DropdownMenuItem onSelect={() => onAction("pause")}>
                      <Pause /> Pause
                    </DropdownMenuItem>
                  ) : null}
                  {g.state === "paused" ? (
                    <DropdownMenuItem onSelect={() => onAction("resume")}>
                      <Play /> Resume
                    </DropdownMenuItem>
                  ) : null}
                  {(g.state === "active" || g.state === "paused") && g.kind === "one_off" ? (
                    <DropdownMenuItem onSelect={() => onAction("complete")}>{trl("Mark completed")}</DropdownMenuItem>
                  ) : null}
                  {g.state === "completed" ? (
                    <DropdownMenuItem onSelect={() => onAction("reopen")}>{trl("Reopen")}</DropdownMenuItem>
                  ) : null}
                  {g.state === "archived" ? (
                    <DropdownMenuItem onSelect={() => onAction("unarchive")}>{trl("Restore")}</DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => onAction("archive")}>{trl("Archive")}</DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem danger onSelect={onDelete}>
                    {trl("Delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <span className="tnum text-2xl font-semibold tracking-tight">{g.percent}%</span>
            <span className="tnum text-sm text-muted-foreground">
              {fmt(BigInt(g.progressMinor), g.currency)} of {fmt(BigInt(g.targetMinor), g.currency)}
            </span>
          </div>
          <ProgressBar
            value={g.percent / 100}
            tone={g.status === "behind" || g.status === "depleted" ? "warning" : "ok"}
            label={`${g.name} progress`}
          />
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">{trl("Set aside")}</dt>
            <dd className="tnum font-medium">{fmt(BigInt(g.backingMinor), g.currency)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{trl("Still to go")}</dt>
            <dd className="tnum font-medium">{fmt(BigInt(g.remainingMinor), g.currency)}</dd>
          </div>
          {!released && g.kind === "one_off" && need !== null ? (
            <>
              <div>
                <dt className="text-xs text-muted-foreground">{trl("Needed each month")}</dt>
                <dd className="tnum font-medium">{fmt(need, g.currency)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{trl("Your pace")}</dt>
                <dd className="tnum font-medium">{fmt(pace, g.currency)} a month</dd>
              </div>
            </>
          ) : null}
        </dl>

        {BigInt(g.consumedMinor) > 0n ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {fmt(BigInt(g.consumedMinor), g.currency)} already spent from this goal.
          </p>
        ) : null}
        {g.openPledges.length > 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Waiting for {g.openPledges.map((p) => fmt(BigInt(p.amountMinor), g.currency)).join(", ")} to
            arrive.
          </p>
        ) : null}
        {g.kind === "one_off" ? (
          <GoalPots goalId={g.id} currency={g.currency} canWrite={canWrite && !released} />
        ) : null}
        <p className="mt-auto pt-4 text-xs text-muted-foreground">
          Backed by {g.accounts.map((a) => a.name).join(", ") || "no account"}
        </p>
      </Card>
    </li>
  );
}

// ------------------------------------------------------------------ form
function GoalForm({ initial, onDone }: { initial?: Goal; onDone: () => void }) {
  const me = useMe();
  const accounts = useAccounts();
  const home = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const fundable = (accounts.data ?? []).filter(
    (a: Account) =>
      !a.archived &&
      ["bank", "cash", "investment"].includes(a.kind) &&
      a.currency === (initial?.currency ?? home),
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<"one_off" | "maintained">(initial?.kind ?? "one_off");
  const [target, setTarget] = useState<bigint | null>(initial ? BigInt(initial.targetMinor) : null);
  const [date, setDate] = useState(initial?.targetDate ?? "");
  const [mode, setMode] = useState<"fixed" | "months_of_expenses">(initial?.targetMode ?? "fixed");
  const [months, setMonths] = useState(String(initial?.targetMonths ?? 6));
  const [links, setLinks] = useState<Record<string, { on: boolean; amount: bigint | null; whole: boolean }>>(
    () => {
      const m: Record<string, { on: boolean; amount: bigint | null; whole: boolean }> = {};
      for (const a of initial?.accounts ?? []) {
        m[a.accountId] = {
          on: true,
          whole: a.allocatedMinor === null,
          amount: a.allocatedMinor === null ? null : BigInt(a.allocatedMinor),
        };
      }
      return m;
    },
  );
  const [error, setError] = useState<string | undefined>();

  const save = useMutation({
    mutationFn: (body: object) =>
      initial
        ? api(`/api/goals/${initial.id}`, { method: "PATCH", body })
        : api("/api/goals", { method: "POST", body }),
    onSuccess: () => {
      toast.success(initial ? "Goal updated" : "Goal created");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const chosen = Object.entries(links).filter(([, v]) => v.on);
        if (!name.trim()) return setError("Give the goal a name");
        if (mode === "fixed" && (!target || target <= 0n)) return setError("Enter a target amount");
        if (chosen.length === 0) return setError("Choose at least one account to hold the money");
        for (const [, v] of chosen)
          if (!v.whole && (v.amount === null || v.amount <= 0n))
            return setError("Enter how much to set aside, or use the whole account");
        setError(undefined);
        save.mutate({
          name: name.trim(),
          kind,
          targetMinor: (mode === "months_of_expenses" ? (target ?? 100n) : (target ?? 0n)).toString(),
          targetDate: kind === "maintained" ? null : date || null,
          targetMode: mode,
          targetMonths: mode === "months_of_expenses" ? Number(months) : null,
          accounts: chosen.map(([accountId, v]) => ({
            accountId,
            allocatedMinor: v.whole ? null : (v.amount as bigint).toString(),
          })),
        });
      }}
    >
      <Field label={trl("Name")} required>
        {(p) => (
          <Input
            {...p}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            autoFocus
            placeholder={trl("Emergency fund, Goa trip, new laptop")}
          />
        )}
      </Field>
      <Field label={trl("What kind of goal")}>
        {(p) => (
          <Select
            {...p}
            value={kind}
            onValueChange={(v) => setKind(v as "one_off" | "maintained")}
            options={[
              { value: "one_off", label: "Save up to a target" },
              { value: "maintained", label: "Keep a reserve topped up" },
            ]}
          />
        )}
      </Field>
      <Field label={trl("Target")}>
        {(p) => (
          <Select
            {...p}
            value={mode}
            onValueChange={(v) => setMode(v as "fixed" | "months_of_expenses")}
            options={[
              { value: "fixed", label: "A fixed amount" },
              { value: "months_of_expenses", label: "A number of months of my spending" },
            ]}
          />
        )}
      </Field>
      {mode === "fixed" ? (
        <Field label={trl("Amount")} required>
          {(p) => (
            <MoneyInput
              {...p}
              valueMinor={target}
              currency={initial?.currency ?? home}
              onChange={setTarget}
            />
          )}
        </Field>
      ) : (
        <Field
          label={trl("Months of spending")}
          help="Uses the typical month over the last six, so it moves with your life."
        >
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={months}
              onChange={(e) => setMonths(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </Field>
      )}
      {kind === "one_off" ? (
        <Field label={trl("Target date")} help="Optional. With a date you see how much to set aside each month.">
          {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
      ) : null}

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">{trl("Where the money is kept")}</legend>
        {fundable.length === 0 ? (
          <p className="text-sm text-muted-foreground">{trl("Add a bank, cash or investment account first.")}</p>
        ) : (
          fundable.map((a) => {
            const v = links[a.id] ?? { on: false, whole: true, amount: null };
            return (
              <div key={a.id} className="rounded-lg border border-border p-3">
                <label
                  htmlFor={`g-${a.id}`}
                  className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"
                >
                  <Checkbox
                    id={`g-${a.id}`}
                    checked={v.on}
                    onCheckedChange={(c) => setLinks({ ...links, [a.id]: { ...v, on: c === true } })}
                  />
                  <span className="font-medium">{a.name}</span>
                  <span className="tnum ml-auto text-muted-foreground">
                    {fmt(BigInt(a.balanceMinor), a.currency)}
                  </span>
                </label>
                {v.on ? (
                  <div className="mt-2 space-y-2 pl-8">
                    <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--primary)]"
                        checked={v.whole}
                        onChange={(e) => setLinks({ ...links, [a.id]: { ...v, whole: e.target.checked } })}
                      />
                      Use whatever this account holds
                    </label>
                    {!v.whole ? (
                      <MoneyInput
                        aria-label={`Amount to set aside in ${a.name}`}
                        valueMinor={v.amount}
                        currency={a.currency}
                        onChange={(amount) => setLinks({ ...links, [a.id]: { ...v, amount } })}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </fieldset>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {initial ? "Save changes" : "Create goal"}
        </Button>
      </div>
    </form>
  );
}

function PledgeForm({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const [accountId, setAccountId] = useState(goal.accounts[0]?.accountId ?? "");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/goals/${goal.id}/pledges`, { method: "POST", body }),
    onSuccess: () => {
      toast.success("Pledge noted");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!amount || amount <= 0n) return setError("Enter an amount above zero");
        setError(undefined);
        save.mutate({ accountId, amountMinor: amount.toString(), kind: "transfer" });
      }}
    >
      <Field label={trl("Into which account")}>
        {(p) => (
          <Select
            {...p}
            value={accountId}
            onValueChange={setAccountId}
            options={goal.accounts.map((a) => ({ value: a.accountId, label: a.name }))}
          />
        )}
      </Field>
      <Field label={trl("Amount")} required error={error}>
        {(p) => <MoneyInput {...p} valueMinor={amount} currency={goal.currency} onChange={setAmount} />}
      </Field>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          <Banknote aria-hidden="true" /> Pledge
        </Button>
      </div>
    </form>
  );
}

function SpendForm({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const [accountId, setAccountId] = useState(goal.accounts[0]?.accountId ?? "");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/goals/${goal.id}/consume`, { method: "POST", body }),
    onSuccess: () => {
      toast.success("Recorded");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!amount || amount <= 0n) return setError("Enter an amount above zero");
        setError(undefined);
        save.mutate({ accountId, amountMinor: amount.toString() });
      }}
    >
      {goal.accounts.length > 1 ? (
        <Field label={trl("Paid from")}>
          {(p) => (
            <Select
              {...p}
              value={accountId}
              onValueChange={setAccountId}
              options={goal.accounts.map((a) => ({ value: a.accountId, label: a.name }))}
            />
          )}
        </Field>
      ) : null}
      <Field label={trl("Amount used")} required error={error}>
        {(p) => <MoneyInput {...p} valueMinor={amount} currency={goal.currency} onChange={setAmount} />}
      </Field>
      <p className="text-sm text-muted-foreground">
        {trl("Also record the real payment as a transaction. This only moves the amount from \"set aside\" to \"used\".")}
      </p>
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
