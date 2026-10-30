import { DEFAULT_CURRENCY } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Eye, History, Play, Plus, Trash2, Workflow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CategorySelect } from "@/components/CategorySelect";
import { PageHeader } from "@/components/PageHeader";
import { RecipesPanel } from "@/components/RecipesPanel";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel, minorToInputText, parseAmountText } from "@/lib/money";
import {
  errorMessage,
  invalidateMoney,
  useAccounts,
  useCategories,
  useMe,
  useMerchants,
  useTags,
} from "@/lib/queries";

import { trl } from "@/lib/i18n";
// ------------------------------------------------------------------ shapes (mirror the engine)
type Cond =
  | { field: "payee" | "memo" | "notes"; op: string; value?: string }
  | { field: "amount"; op: string; value: string }
  | { field: "type"; op: "equals"; value: string }
  | { field: "merchant" | "category" | "tag" | "account"; op: string; value: string };
interface Group {
  match: "all" | "any";
  items: (Cond | Group)[];
}
type Act =
  | { type: "set_category"; categoryId: string }
  | { type: "add_tags"; tagIds: string[] }
  | { type: "set_merchant"; merchantId: string }
  | { type: "set_payee"; value: string }
  | { type: "exclude" }
  | { type: "set_kind"; kind: "standard" | "one_time" };
interface RuleItem {
  id: string;
  name: string;
  active: boolean;
  priority: number;
  conditions: Group;
  actions: Act[];
  stopProcessing: boolean;
  effectiveDate: string | null;
}
interface RunItem {
  id: string;
  ruleName: string;
  execution: string;
  status: string;
  matched: number;
  modified: number;
  executedAt: string;
}

const FIELD_LABEL: Record<string, string> = {
  payee: "Payee",
  memo: "Description",
  notes: "Notes",
  amount: "Amount",
  type: "Kind of money",
  merchant: "Merchant",
  category: "Category",
  tag: "Tag",
  account: "Account",
};
const TEXT_OPS = [
  { value: "contains", label: "contains" },
  { value: "equals", label: "is exactly" },
  { value: "starts_with", label: "starts with" },
  { value: "regex", label: "matches pattern" },
  { value: "is_empty", label: "is empty" },
];
const NUM_OPS = [
  { value: "gt", label: "is more than" },
  { value: "gte", label: "is at least" },
  { value: "lt", label: "is less than" },
  { value: "lte", label: "is at most" },
  { value: "equals", label: "is exactly" },
];
const SEL_OPS = [
  { value: "equals", label: "is" },
  { value: "not_equals", label: "is not" },
];
const ACTION_LABEL: Record<Act["type"], string> = {
  set_category: "Set the category",
  add_tags: "Add tags",
  set_merchant: "Set the merchant",
  set_payee: "Rename the payee",
  exclude: "Leave out of reports",
  set_kind: "Mark as one-off",
};
const EXEC_LABEL: Record<string, string> = {
  manual: "Run by hand",
  auto: "New transaction",
  import: "Import",
  bulk: "Run all",
};

const blankCond = (): Cond => ({ field: "payee", op: "contains", value: "" });

/** A rule hidden behind an earlier, broader one: the server says so in a plain sentence. */
function showWarnings(r: unknown) {
  const warnings = (r as { warnings?: string[] } | null)?.warnings ?? [];
  for (const w of warnings) toast.warning(w, { duration: 12_000 });
}

export function RulesPage() {
  const qc = useQueryClient();
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const rules = useQuery({
    queryKey: ["rules"],
    queryFn: async () => (await api<{ rules: RuleItem[] }>("/api/rules")).rules,
  });
  const runs = useQuery({
    queryKey: ["rule-runs"],
    queryFn: async () => (await api<{ runs: RunItem[] }>("/api/rules/runs")).runs,
  });
  const [editing, setEditing] = useState<RuleItem | "new" | null>(null);
  const [deleting, setDeleting] = useState<RuleItem | null>(null);
  const [previewing, setPreviewing] = useState<{
    rule: RuleItem;
    matched: number;
    wouldChange: number;
  } | null>(null);
  const list = rules.data ?? [];

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["rules"] });
    await qc.invalidateQueries({ queryKey: ["rule-runs"] });
    await invalidateMoney(qc);
  };
  const toggle = useMutation({
    mutationFn: (r: RuleItem) =>
      api(`/api/rules/${r.id}`, {
        method: "PUT",
        body: {
          name: r.name,
          conditions: r.conditions,
          actions: r.actions,
          priority: r.priority,
          active: !r.active,
          stopProcessing: r.stopProcessing,
          effectiveDate: r.effectiveDate,
        },
      }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const order = useMutation({
    mutationFn: (ids: string[]) => api("/api/rules/order", { method: "PUT", body: { ids } }),
    onSuccess: async (r) => {
      await refresh();
      showWarnings(r);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/rules/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const runOne = useMutation({
    mutationFn: (id: string) =>
      api<{ matched: number; modified: number }>(`/api/rules/${id}/run`, { method: "POST", body: {} }),
    onSuccess: async (r) => {
      await refresh();
      toast.success(
        r.modified === 0
          ? "Nothing needed changing"
          : `Changed ${r.modified} transaction${r.modified === 1 ? "" : "s"}`,
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const runAll = useMutation({
    mutationFn: () =>
      api<{ processed: number; modified: number }>("/api/rules/run", { method: "POST", body: {} }),
    onSuccess: async (r) => {
      await refresh();
      toast.success(`Checked ${r.processed}, changed ${r.modified}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const preview = useMutation({
    mutationFn: async (rule: RuleItem) => {
      const r = await api<{ matched: number; wouldChange: number }>(`/api/rules/${rule.id}/preview`, {
        method: "POST",
        body: {},
      });
      return { rule, ...r };
    },
    onSuccess: setPreviewing,
    onError: (e) => toast.error(errorMessage(e)),
  });

  const move = (i: number, delta: number) => {
    const ids = list.map((r) => r.id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
    order.mutate(ids);
  };

  return (
    <>
      <PageHeader
        title={trl("Rules")}
        description={trl("Sort transactions automatically. Rules run in order; the first rule to set something wins.")}
        actions={
          canWrite ? (
            <>
              <Button variant="secondary" loading={runAll.isPending} onClick={() => runAll.mutate()}>
                <Play aria-hidden="true" /> Run all rules
              </Button>
              <Button variant="primary" onClick={() => setEditing("new")}>
                <Plus aria-hidden="true" /> New rule
              </Button>
            </>
          ) : null
        }
      />
      <Tabs defaultValue="rules">
        <TabsList aria-label={trl("Rules views")}>
          <TabsTrigger value="rules">{trl("Your rules")}</TabsTrigger>
          <TabsTrigger value="history">{trl("Run history")}</TabsTrigger>
        </TabsList>

        <TabsContent value="rules" className="mt-5 outline-none">
          {rules.isPending ? (
            <Skeleton className="h-40" />
          ) : list.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Workflow />}
                title={trl("No rules yet")}
                description={trl("A rule says: when the payee contains “swiggy” and the amount is under ₹1,000, file it under Food and tag it. Rules run on every new transaction and import.")}
                action={
                  canWrite ? (
                    <Button variant="primary" onClick={() => setEditing("new")}>
                      <Plus aria-hidden="true" /> Add your first rule
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <Card>
              <ol className="divide-y divide-border">
                {list.map((r, i) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        <span className="tnum text-muted-foreground">{i + 1}.</span>
                        <span className="truncate">{r.name || summarise(r.conditions)}</span>
                        {r.stopProcessing ? <Badge>{trl("Stops here")}</Badge> : null}
                        {r.effectiveDate ? <Badge>From {dateLabel(r.effectiveDate)}</Badge> : null}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {r.name ? `${summarise(r.conditions)} → ` : "→ "}
                        {r.actions.map((a) => ACTION_LABEL[a.type]).join(", ")}
                      </span>
                    </span>
                    {canWrite ? (
                      <span className="flex items-center gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Move rule ${i + 1} up`}
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Move rule ${i + 1} down`}
                          disabled={i === list.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <ArrowDown />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Preview ${r.name || "rule"}`}
                          onClick={() => preview.mutate(r)}
                        >
                          <Eye />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Run ${r.name || "rule"} now`}
                          onClick={() => runOne.mutate(r.id)}
                        >
                          <Play />
                        </Button>
                        <Switch
                          checked={r.active}
                          onCheckedChange={() => toggle.mutate(r)}
                          aria-label={`${r.name || "Rule"} is ${r.active ? "on" : "paused"}`}
                        />
                        <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                          {trl("Edit")}
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Delete ${r.name || "rule"}`}
                          onClick={() => setDeleting(r)}
                        >
                          <Trash2 />
                        </Button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            </Card>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            {trl("Things you set by hand are never overwritten by a rule. Use “Run all rules” after editing; new transactions and imports are handled automatically.")}
          </p>
        </TabsContent>

        <TabsContent value="history" className="mt-5 outline-none">
          <Card>
            {(runs.data ?? []).length === 0 ? (
              <EmptyState
                icon={<History />}
                title={trl("No runs yet")}
                description={trl("Each time a rule runs over existing transactions it is recorded here.")}
              />
            ) : (
              <CardBody className="p-0">
                <table className="w-full min-w-[520px] text-sm">
                  <caption className="sr-only">{trl("Rule runs")}</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th scope="col" className="px-4 py-3 font-medium">
                        {trl("When")}
                      </th>
                      <th scope="col" className="py-3 pr-3 font-medium">
                        {trl("Rule")}
                      </th>
                      <th scope="col" className="py-3 pr-3 font-medium">
                        {trl("Triggered by")}
                      </th>
                      <th scope="col" className="py-3 pr-3 text-right font-medium">
                        {trl("Matched")}
                      </th>
                      <th scope="col" className="py-3 pr-4 text-right font-medium">
                        {trl("Changed")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(runs.data ?? []).map((r) => (
                      <tr key={r.id} className="border-b border-border/60 last:border-0">
                        <td className="tnum whitespace-nowrap px-4 py-2 text-muted-foreground">
                          {new Date(r.executedAt).toLocaleString()}
                        </td>
                        <td className="py-2 pr-3">{r.ruleName || "(deleted rule)"}</td>
                        <td className="py-2 pr-3">{EXEC_LABEL[r.execution] ?? r.execution}</td>
                        <td className="tnum py-2 pr-3 text-right">{r.matched}</td>
                        <td className="tnum py-2 pr-4 text-right font-medium">{r.modified}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardBody>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent
          title={editing === "new" ? "New rule" : "Edit rule"}
          side="right"
          className="max-w-2xl"
        >
          {editing ? (
            <RuleForm
              initial={editing === "new" ? undefined : editing}
              onDone={() => {
                setEditing(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!previewing} onOpenChange={(o) => !o && setPreviewing(null)}>
        <DialogContent title={trl("What this rule would do")} side="right">
          {previewing ? (
            <div className="space-y-3 text-sm">
              <p>
                <strong>{previewing.matched}</strong> transaction{previewing.matched === 1 ? "" : "s"} match.{" "}
                <strong>{previewing.wouldChange}</strong> would change.
              </p>
              <p className="text-muted-foreground">
                {trl("Nothing has been changed. Use the play button to apply it.")}
              </p>
              <DialogClose asChild>
                <Button variant="secondary">{trl("Close")}</Button>
              </DialogClose>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={trl("Delete this rule?")}
        description={trl("Transactions it already changed keep their values.")}
        confirmLabel="Delete rule"
        loading={del.isPending}
        onConfirm={() => deleting && del.mutate(deleting.id)}
      />
      <RecipesPanel />
    </>
  );
}

function summarise(g: Group): string {
  const part = (i: Cond | Group): string => {
    if ("items" in i) return `(${i.items.map(part).join(i.match === "all" ? " and " : " or ")})`;
    const label = FIELD_LABEL[i.field] ?? i.field;
    const opLabel = [...TEXT_OPS, ...NUM_OPS, ...SEL_OPS].find((o) => o.value === i.op)?.label ?? i.op;
    return `${label} ${opLabel}${"value" in i && i.value ? ` “${i.value}”` : ""}`;
  };
  return g.items.map(part).join(g.match === "all" ? " and " : " or ") || "No conditions";
}

// ------------------------------------------------------------------ editor
function RuleForm({ initial, onDone }: { initial?: RuleItem; onDone: () => void }) {
  const me = useMe();
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const [name, setName] = useState(initial?.name ?? "");
  const [group, setGroup] = useState<Group>(() => {
    const g = initial?.conditions ?? { match: "all", items: [blankCond()] };
    // amounts are stored in minor units; people type major units
    const toDisplay = (x: Cond | Group): Cond | Group =>
      "items" in x
        ? { ...x, items: x.items.map(toDisplay) }
        : x.field === "amount"
          ? { ...x, value: minorToInputText(BigInt(x.value || "0"), currency) }
          : x;
    return { ...g, items: g.items.map(toDisplay) };
  });
  const [actions, setActions] = useState<Act[]>(
    initial?.actions ?? [{ type: "set_category", categoryId: "" }],
  );
  const [stop, setStop] = useState(initial?.stopProcessing ?? false);
  const [effective, setEffective] = useState(initial?.effectiveDate ?? "");
  const [error, setError] = useState<string | undefined>();

  const save = useMutation({
    mutationFn: (body: object) =>
      initial
        ? api(`/api/rules/${initial.id}`, { method: "PUT", body })
        : api("/api/rules", { method: "POST", body }),
    onSuccess: (r) => {
      toast.success("Rule saved");
      showWarnings(r);
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    let bad: string | undefined;
    const toStored = (x: Cond | Group): Cond | Group => {
      if ("items" in x) return { ...x, items: x.items.map(toStored) };
      if (x.field === "amount") {
        const v = parseAmountText(x.value, currency);
        if (v === null || v < 0n) {
          bad = "Enter amounts like 250 or 250.50";
          return x;
        }
        return { ...x, value: v.toString() };
      }
      return x;
    };
    const conditions = { ...group, items: group.items.map(toStored) };
    if (bad) return setError(bad);
    setError(undefined);
    save.mutate({
      name,
      conditions,
      actions,
      stopProcessing: stop,
      effectiveDate: effective || null,
      priority: initial?.priority ?? 100,
      active: initial?.active ?? true,
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <Field label={trl("Name")} help="Optional. A short label so you can find it later.">
        {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />}
      </Field>

      <fieldset className="space-y-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">{trl("When a transaction matches")}</legend>
        <GroupEditor group={group} onChange={setGroup} depth={0} />
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">{trl("Then")}</legend>
        {actions.map((a, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional drafts
          <div key={i} className="flex items-start gap-2">
            <div className="grid flex-1 gap-2 sm:grid-cols-2">
              <Select
                aria-label={`Action ${i + 1}`}
                value={a.type}
                onValueChange={(t) =>
                  setActions(actions.map((x, k) => (k === i ? blankAction(t as Act["type"]) : x)))
                }
                options={(Object.keys(ACTION_LABEL) as Act["type"][]).map((t) => ({
                  value: t,
                  label: ACTION_LABEL[t],
                }))}
              />
              <ActionValue
                action={a}
                onChange={(next) => setActions(actions.map((x, k) => (k === i ? next : x)))}
                index={i}
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove action ${i + 1}`}
              disabled={actions.length === 1}
              onClick={() => setActions(actions.filter((_, k) => k !== i))}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setActions([...actions, blankAction("add_tags")])}
        >
          <Plus aria-hidden="true" /> Add an action
        </Button>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trl("Only for transactions from")} help="Optional. Older transactions are left alone.">
          {(p) => (
            <Input {...p} type="date" value={effective} onChange={(e) => setEffective(e.target.value)} />
          )}
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 self-end text-sm">
          <input
            type="checkbox"
            className="size-4 accent-[var(--primary)]"
            checked={stop}
            onChange={(e) => setStop(e.target.checked)}
          />
          Stop here: later rules skip a transaction this rule matches
        </label>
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
          {trl("Save rule")}
        </Button>
      </div>
    </form>
  );
}

function blankAction(t: Act["type"]): Act {
  switch (t) {
    case "set_category":
      return { type: "set_category", categoryId: "" };
    case "add_tags":
      return { type: "add_tags", tagIds: [] };
    case "set_merchant":
      return { type: "set_merchant", merchantId: "" };
    case "set_payee":
      return { type: "set_payee", value: "" };
    case "exclude":
      return { type: "exclude" };
    case "set_kind":
      return { type: "set_kind", kind: "one_time" };
  }
}

function ActionValue({
  action,
  onChange,
  index,
}: {
  action: Act;
  onChange: (a: Act) => void;
  index: number;
}) {
  const _cats = useCategories();
  const merchants = useMerchants();
  const tags = useTags();
  const label = `Action ${index + 1} value`;
  switch (action.type) {
    case "set_category":
      return (
        <CategorySelect
          aria-label={label}
          value={action.categoryId}
          onValueChange={(v) => onChange({ type: "set_category", categoryId: v })}
          placeholder={trl("Choose a category")}
        />
      );
    case "set_merchant":
      return (
        <Select
          aria-label={label}
          value={action.merchantId}
          onValueChange={(v) => onChange({ type: "set_merchant", merchantId: v })}
          options={(merchants.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
          placeholder={trl("Choose a merchant")}
        />
      );
    case "add_tags":
      return (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
          {(tags.data ?? []).length === 0 ? (
            <span className="text-sm text-muted-foreground">{trl("Create tags first")}</span>
          ) : null}
          {(tags.data ?? []).map((t) => {
            const on = action.tagIds.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  onChange({
                    type: "add_tags",
                    tagIds: on ? action.tagIds.filter((x) => x !== t.id) : [...action.tagIds, t.id],
                  })
                }
                className={`min-h-9 cursor-pointer rounded-full border px-3 text-sm ${on ? "border-primary bg-accent font-medium" : "border-border text-muted-foreground"}`}
              >
                {t.name}
              </button>
            );
          })}
        </div>
      );
    case "set_payee":
      return (
        <Input
          aria-label={label}
          value={action.value}
          onChange={(e) => onChange({ type: "set_payee", value: e.target.value })}
          maxLength={200}
          placeholder={trl("New name")}
        />
      );
    case "set_kind":
      return (
        <p className="self-center text-sm text-muted-foreground">
          {trl("Counts as real money but stays out of budget averages.")}
        </p>
      );
    case "exclude":
      return (
        <p className="self-center text-sm text-muted-foreground">
          {trl("Keeps the balance right, hides it from reports.")}
        </p>
      );
  }
}

function GroupEditor({
  group,
  onChange,
  depth,
}: {
  group: Group;
  onChange: (g: Group) => void;
  depth: number;
}) {
  const setItem = (i: number, next: Cond | Group) =>
    onChange({ ...group, items: group.items.map((x, k) => (k === i ? next : x)) });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>{trl("Match")}</span>
        <div className="w-28">
          <Select
            aria-label={depth === 0 ? "Match all or any of these" : "Match all or any in this group"}
            value={group.match}
            onValueChange={(v) => onChange({ ...group, match: v as "all" | "any" })}
            options={[
              { value: "all", label: "all" },
              { value: "any", label: "any" },
            ]}
          />
        </div>
        <span>{trl("of these")}</span>
      </div>
      {group.items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional drafts; keyed by field so a changed field gets fresh selects
        <div key={`${i}-${"items" in item ? "group" : item.field}`}>
          {"items" in item ? (
            <div className="rounded-lg border border-dashed border-border p-3">
              <GroupEditor group={item} onChange={(g) => setItem(i, g)} depth={depth + 1} />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="mt-2"
                onClick={() => onChange({ ...group, items: group.items.filter((_, k) => k !== i) })}
              >
                {trl("Remove group")}
              </Button>
            </div>
          ) : (
            <ConditionRow
              cond={item}
              index={i}
              depth={depth}
              onChange={(c) => setItem(i, c)}
              onRemove={
                group.items.length > 1 || depth > 0
                  ? () => onChange({ ...group, items: group.items.filter((_, k) => k !== i) })
                  : undefined
              }
            />
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => onChange({ ...group, items: [...group.items, blankCond()] })}
        >
          <Plus aria-hidden="true" /> Add a condition
        </Button>
        {depth === 0 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              onChange({ ...group, items: [...group.items, { match: "any", items: [blankCond()] }] })
            }
          >
            {trl("Add a group")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ConditionRow({
  cond,
  index,
  depth,
  onChange,
  onRemove,
}: {
  cond: Cond;
  index: number;
  depth: number;
  onChange: (c: Cond) => void;
  onRemove?: () => void;
}) {
  const cats = useCategories();
  const merchants = useMerchants();
  const tags = useTags();
  const accounts = useAccounts();
  const prefix = `${depth > 0 ? "Group condition" : "Condition"} ${index + 1}`;
  const isText = cond.field === "payee" || cond.field === "memo" || cond.field === "notes";
  const ops = isText ? TEXT_OPS : cond.field === "amount" ? NUM_OPS : SEL_OPS;

  const reset = (field: string): Cond => {
    if (field === "payee" || field === "memo" || field === "notes")
      return { field, op: "contains", value: "" };
    if (field === "amount") return { field: "amount", op: "gt", value: "" };
    if (field === "type") return { field: "type", op: "equals", value: "expense" };
    return { field: field as "merchant", op: "equals", value: "" };
  };

  let valueInput: React.ReactNode = null;
  if (isText && cond.op !== "is_empty") {
    valueInput = (
      <Input
        aria-label={`${prefix} value`}
        value={cond.value ?? ""}
        onChange={(e) => onChange({ ...cond, value: e.target.value } as Cond)}
        maxLength={200}
      />
    );
  } else if (cond.field === "amount") {
    valueInput = (
      <Input
        aria-label={`${prefix} value`}
        inputMode="decimal"
        value={cond.value}
        onChange={(e) => onChange({ ...cond, value: e.target.value })}
        placeholder="250"
      />
    );
  } else if (cond.field === "type") {
    valueInput = (
      <Select
        aria-label={`${prefix} value`}
        value={cond.value}
        onValueChange={(v) => onChange({ field: "type", op: "equals", value: v })}
        options={[
          { value: "expense", label: "Money out" },
          { value: "income", label: "Money in" },
          { value: "transfer", label: "A transfer" },
        ]}
      />
    );
  } else if (!isText) {
    const opts =
      cond.field === "category"
        ? [
            { value: "none", label: "No category" },
            ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]
        : cond.field === "merchant"
          ? [
              { value: "none", label: "No merchant" },
              ...(merchants.data ?? []).map((m) => ({ value: m.id, label: m.name })),
            ]
          : cond.field === "tag"
            ? [
                { value: "none", label: "No tags" },
                ...(tags.data ?? []).map((t) => ({ value: t.id, label: t.name })),
              ]
            : (accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }));
    valueInput = (
      <Select
        aria-label={`${prefix} value`}
        value={cond.value ?? ""}
        onValueChange={(v) => onChange({ ...cond, value: v } as Cond)}
        options={opts}
        placeholder={trl("Choose")}
      />
    );
  }

  return (
    <div className="grid gap-2 sm:grid-cols-12">
      <div className="sm:col-span-3">
        <Select
          aria-label={`${prefix} field`}
          value={cond.field}
          onValueChange={(f) => onChange(reset(f))}
          options={Object.entries(FIELD_LABEL).map(([value, label]) => ({ value, label }))}
        />
      </div>
      <div className="sm:col-span-3">
        {cond.field === "type" ? (
          <p className="flex min-h-11 items-center text-sm text-muted-foreground sm:min-h-9">{trl("is")}</p>
        ) : (
          <Select
            aria-label={`${prefix} comparison`}
            value={cond.op}
            onValueChange={(op) => onChange({ ...cond, op } as Cond)}
            options={ops}
          />
        )}
      </div>
      <div className="sm:col-span-5">{valueInput}</div>
      <div className="flex items-center justify-end sm:col-span-1">
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove ${prefix.toLowerCase()}`}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
