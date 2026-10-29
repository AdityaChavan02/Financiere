import { DEFAULT_CURRENCY } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Lightbulb,
  PiggyBank,
  Plus,
  Repeat,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { CategorySelect } from "@/components/CategorySelect";
import { CatIcon } from "@/components/CatIcon";
import { MoneyInput, MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form";
import { ProgressBar, Switch } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { buildTree } from "@/lib/category-tree";
import { fmt, monthLabel } from "@/lib/money";
import { errorMessage, invalidateMoney, useCategories, useMe, useMoneyMutation } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Line {
  categoryId: string;
  budgetMinor: string;
  rolledInMinor: string;
  spentMinor: string;
  availableMinor: string;
  remainingMinor: string;
  billsReservedMinor: string;
  freeMinor: string;
  ratio: number;
  status: "ok" | "warning" | "over";
  rolloverEnabled: boolean;
  rolloverFrom: string | null;
  typicalMinor: string;
  suggestedDailyMinor: string | null;
}
interface BudgetData {
  month: string;
  currency: string;
  lines: Line[];
  carriedOnly: { categoryId: string; carriedMinor: string }[];
  unbudgeted: { categoryId: string | null; spentMinor: string }[];
  summary: {
    budgetedMinor: string;
    spentOnBudgetedMinor: string;
    unbudgetedSpentMinor: string;
    expectedIncomeMinor: string | null;
    actualIncomeMinor: string;
    unallocatedMinor: string | null;
  };
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export function BudgetsPage() {
  const qc = useQueryClient();
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("en-CA").slice(0, 7));
  const data = useQuery({
    queryKey: ["budgets", month],
    queryFn: () => api<BudgetData>("/api/budgets", { query: { month } }),
  });
  const suggest = useQuery({
    queryKey: ["budgets", "suggest", month],
    queryFn: () =>
      api<{ suggestions: { categoryId: string; typicalMinor: string; months: number }[] }>(
        "/api/budgets/suggest",
        {
          query: { month },
        },
      ),
  });
  const cats = useCategories();
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const expenseCats = (cats.data ?? []).filter((c) => c.kind === "expense");
  const catName = (id: string | null) =>
    id ? ((cats.data ?? []).find((c) => c.id === id)?.name ?? "Unknown") : "Uncategorised";
  const catColor = (id: string) => (cats.data ?? []).find((c) => c.id === id)?.color ?? "#64748b";
  const lineBy = new Map((data.data?.lines ?? []).map((l) => [l.categoryId, l]));

  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<bigint | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [incomeDraft, setIncomeDraft] = useState<bigint | null>(null);
  const [incomeEditing, setIncomeEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addCat, setAddCat] = useState("");
  const [addAmount, setAddAmount] = useState<bigint | null>(null);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["budgets"] });
    await invalidateMoney(qc);
  };
  const save = useMoneyMutation(
    (v: { categoryId: string; amountMinor: string }) =>
      api("/api/budgets", { method: "PUT", body: { month, ...v } }),
    { success: "Budget saved" },
  );
  const rollover = useMutation({
    mutationFn: (v: { categoryId: string; enabled: boolean }) =>
      api("/api/budgets/rollover", { method: "PUT", body: { ...v, fromMonth: month } }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const copy = useMutation({
    mutationFn: () =>
      api<{ copied: number }>("/api/budgets/copy", {
        method: "POST",
        body: { from: shiftMonth(month, -1), to: month },
      }),
    onSuccess: async (r) => {
      await refresh();
      toast.success(
        r.copied === 0
          ? "Nothing to copy"
          : `Copied ${r.copied} budget${r.copied === 1 ? "" : "s"} from last month`,
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const income = useMutation({
    mutationFn: (v: bigint | null) =>
      api("/api/budgets/income", {
        method: "PUT",
        body: { month, expectedIncomeMinor: v === null ? null : v.toString() },
      }),
    onSuccess: async () => {
      await refresh();
      setIncomeEditing(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const d = data.data;
  const totalBudget = d ? BigInt(d.summary.budgetedMinor) : 0n;
  const totalSpent = d ? BigInt(d.summary.spentOnBudgetedMinor) : 0n;

  const tree = useMemo(() => buildTree(cats.data ?? []), [cats.data]);
  const rootOf = (id: string) => {
    let n = tree.byId.get(id);
    while (n?.parentId && tree.byId.get(n.parentId)) n = tree.byId.get(n.parentId);
    return n;
  };
  type RowItem =
    | { type: "header"; key: string; name: string; budget: bigint; spent: bigint }
    | { type: "cat"; cat: (typeof expenseCats)[number] };
  const rowsToShow: RowItem[] = (() => {
    if (!d) return [];
    const carried = new Set(d.carriedOnly.map((x) => x.categoryId));
    const mine = expenseCats.filter((c) => lineBy.has(c.id) || carried.has(c.id));
    const groups = new Map<string, { name: string; cats: typeof mine }>();
    for (const c of mine) {
      const r = rootOf(c.id);
      const key = r?.id ?? c.id;
      const g = groups.get(key) ?? { name: r?.name ?? c.name, cats: [] };
      g.cats.push(c);
      groups.set(key, g);
    }
    const out: RowItem[] = [];
    for (const [key, g] of [...groups.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name))) {
      let budget = 0n;
      let spent = 0n;
      for (const c of g.cats) {
        const l = lineBy.get(c.id);
        if (l) {
          budget += BigInt(l.availableMinor);
          spent += BigInt(l.spentMinor);
        }
      }
      out.push({ type: "header", key, name: g.name, budget, spent });
      for (const c of g.cats.sort((a, b) => a.name.localeCompare(b.name))) out.push({ type: "cat", cat: c });
    }
    return out;
  })();
  // categories people usually spend in that have no budget yet, biggest first
  const suggestions = (suggest.data?.suggestions ?? [])
    .filter((s) => !lineBy.has(s.categoryId) && expenseCats.some((c) => c.id === s.categoryId))
    .sort((a, b) => Number(BigInt(b.typicalMinor) - BigInt(a.typicalMinor)))
    .slice(0, 6);
  // where in the month we are: so "left" can be read against "time left"
  const today = new Date();
  const isThisMonth = month === today.toLocaleDateString("en-CA").slice(0, 7);
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const dayNo = today.getDate();
  const daysLeft = Math.max(1, daysInMonth - dayNo + 1);

  return (
    <>
      <PageHeader
        title={trl("Budgets")}
        description={trl("Decide what each category may use this month, then watch it.")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canWrite ? (
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Plus aria-hidden="true" /> Add a budget
              </Button>
            ) : null}
            {canWrite ? (
              <Button variant="secondary" loading={copy.isPending} onClick={() => copy.mutate()}>
                <Copy aria-hidden="true" /> Copy last month
              </Button>
            ) : null}
            <div className="flex items-center gap-1" role="group" aria-label={trl("Month")}>
              <Button
                variant="secondary"
                size="icon"
                aria-label={trl("Previous month")}
                onClick={() => setMonth((m) => shiftMonth(m, -1))}
              >
                <ChevronLeft />
              </Button>
              <span className="min-w-32 text-center text-sm font-medium" aria-live="polite">
                {monthLabel(month, "long")}
              </span>
              <Button
                variant="secondary"
                size="icon"
                aria-label={trl("Next month")}
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
              >
                <ChevronRight />
              </Button>
            </div>
            <Dialog open={adding} onOpenChange={setAdding}>
              <DialogContent
                title={`Add a budget for ${monthLabel(month, "long")}`}
                description={trl("Choose a category and how much it may use this month.")}
              >
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!addCat || addAmount === null) return;
                    save.mutate(
                      { categoryId: addCat, amountMinor: addAmount.toString() },
                      {
                        onSuccess: () => {
                          setAdding(false);
                          setAddCat("");
                          setAddAmount(null);
                        },
                      },
                    );
                  }}
                >
                  <Field label={trl("Category")} required>
                    {(p) => (
                      <CategorySelect
                        {...p}
                        value={addCat}
                        kinds={["expense"]}
                        onValueChange={(v) => {
                          setAddCat(v);
                          const typical = suggest.data?.suggestions.find((x) => x.categoryId === v);
                          if (typical && addAmount === null) setAddAmount(BigInt(typical.typicalMinor));
                        }}
                        placeholder={trl("Choose a category")}
                      />
                    )}
                  </Field>
                  <Field
                    label={trl("Amount for the month")}
                    required
                    help={
                      addCat && suggest.data?.suggestions.find((x) => x.categoryId === addCat)
                        ? "Filled in from what you usually spend. Change it if you like."
                        : undefined
                    }
                  >
                    {(p) => (
                      <MoneyInput {...p} valueMinor={addAmount} currency={currency} onChange={setAddAmount} />
                    )}
                  </Field>
                  <div className="flex justify-end gap-2 pt-2">
                    <DialogClose asChild>
                      <Button type="button" variant="secondary">
                        {trl("Cancel")}
                      </Button>
                    </DialogClose>
                    <Button
                      type="submit"
                      variant="primary"
                      loading={save.isPending}
                      disabled={!addCat || addAmount === null}
                    >
                      {trl("Save budget")}
                    </Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        }
      />

      {data.isPending || cats.isPending ? (
        <Skeleton className="h-64" />
      ) : expenseCats.length === 0 ? (
        <Card>
          <EmptyState
            icon={<PiggyBank />}
            title={trl("No spending categories")}
            description={trl("Add categories first, then set a budget for each.")}
          />
        </Card>
      ) : d ? (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Budgeted")}</p>
              <p className="tnum mt-1 text-xl font-semibold">{fmt(totalBudget, currency)}</p>
              {totalBudget > 0n ? (
                <div className="mt-3">
                  <ProgressBar
                    value={Number((totalSpent * 1000n) / totalBudget) / 1000}
                    tone={
                      totalSpent > totalBudget
                        ? "over"
                        : totalSpent * 100n >= totalBudget * 85n
                          ? "warning"
                          : "ok"
                    }
                    label={`Overall budget used: ${fmt(totalSpent, currency)} of ${fmt(totalBudget, currency)}`}
                  />
                  <p className="tnum mt-1 text-xs text-muted-foreground">{fmt(totalSpent, currency)} spent</p>
                </div>
              ) : null}
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Expected income")}</p>
              {incomeEditing ? (
                <form
                  className="mt-2 flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    income.mutate(incomeDraft);
                  }}
                >
                  <div className="w-36">
                    <MoneyInput
                      valueMinor={incomeDraft}
                      currency={currency}
                      onChange={setIncomeDraft}
                      aria-label={trl("Expected income for the month")}
                    />
                  </div>
                  <Button type="submit" size="sm" variant="primary" loading={income.isPending}>
                    {trl("Save")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setIncomeEditing(false)}>
                    {trl("Cancel")}
                  </Button>
                </form>
              ) : d.summary.expectedIncomeMinor !== null ? (
                <>
                  <p className="tnum mt-1 text-xl font-semibold">
                    {fmt(BigInt(d.summary.expectedIncomeMinor), currency)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {BigInt(d.summary.unallocatedMinor ?? "0") >= 0n
                      ? `${fmt(BigInt(d.summary.unallocatedMinor ?? "0"), currency)} not yet planned`
                      : `Budgets exceed income by ${fmt(-BigInt(d.summary.unallocatedMinor ?? "0"), currency)}`}
                    {" · "}
                    {fmt(BigInt(d.summary.actualIncomeMinor), currency)} received
                  </p>
                  {canWrite ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-1 px-0"
                      onClick={() => {
                        setIncomeDraft(BigInt(d.summary.expectedIncomeMinor ?? "0"));
                        setIncomeEditing(true);
                      }}
                    >
                      {trl("Change")}
                    </Button>
                  ) : null}
                </>
              ) : canWrite ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-2"
                  onClick={() => {
                    setIncomeDraft(BigInt(d.summary.actualIncomeMinor));
                    setIncomeEditing(true);
                  }}
                >
                  {trl("Plan your income")}
                </Button>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">{trl("Not set")}</p>
              )}
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Spent outside any budget")}</p>
              <p className="tnum mt-1 text-xl font-semibold">
                {fmt(BigInt(d.summary.unbudgetedSpentMinor), currency)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {d.unbudgeted.length === 0
                  ? "Everything you spent has a budget"
                  : `${d.unbudgeted.length} categor${d.unbudgeted.length === 1 ? "y" : "ies"} without one`}
              </p>
            </Card>
          </div>

          {isThisMonth && totalBudget > 0n ? (
            <PaceLine
              dayNo={dayNo}
              daysInMonth={daysInMonth}
              daysLeft={daysLeft}
              totalBudget={totalBudget}
              totalSpent={totalSpent}
              currency={currency}
            />
          ) : null}

          {rowsToShow.length === 0 ? (
            <Card>
              <EmptyState
                icon={<PiggyBank />}
                title={trl("No budgets for this month yet")}
                description={trl("Choose what each category may use. Start with the ones you spend in most.")}
                action={
                  canWrite ? (
                    <Button variant="primary" onClick={() => setAdding(true)}>
                      <Plus aria-hidden="true" /> Add a budget
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <Card>
              <CardBody className="p-0">
                <ul className="divide-y divide-border">
                  {rowsToShow.map((item) => {
                    if (item.type === "header")
                      return (
                        <li
                          key={`h-${item.key}`}
                          className="flex items-baseline justify-between gap-3 bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground"
                        >
                          <span className="uppercase tracking-wide">{item.name}</span>
                          <span className="tnum">
                            {fmt(item.spent, currency)} of {fmt(item.budget, currency)}
                          </span>
                        </li>
                      );
                    const c = item.cat;
                    const line = lineBy.get(c.id);
                    const isEditing = editing === c.id;
                    const typical = suggest.data?.suggestions.find((s) => s.categoryId === c.id);
                    const carriedOnly = d.carriedOnly.find((x) => x.categoryId === c.id);
                    return (
                      <li key={c.id} className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span
                              className="flex size-8 shrink-0 items-center justify-center rounded-lg text-white"
                              style={{ background: c.color }}
                              aria-hidden="true"
                            >
                              <CatIcon icon={c.icon} className="size-4" />
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-medium">{c.name}</span>
                              {tree.byId.get(c.id)?.parentId ? (
                                <span className="block truncate text-xs text-muted-foreground">
                                  {tree.byId.get(c.id)?.path.replace(/ > [^>]*$/, "")}
                                </span>
                              ) : null}
                            </span>
                            {line?.rolloverEnabled ? (
                              <Badge tone="primary">
                                <Repeat className="size-3" aria-hidden="true" /> Carries over
                              </Badge>
                            ) : null}
                          </span>
                          {isEditing ? (
                            <form
                              className="flex items-center gap-2"
                              onSubmit={(e) => {
                                e.preventDefault();
                                save.mutate(
                                  { categoryId: c.id, amountMinor: (draft ?? 0n).toString() },
                                  { onSuccess: () => setEditing(null) },
                                );
                              }}
                            >
                              <div className="w-36">
                                <MoneyInput
                                  valueMinor={draft}
                                  currency={currency}
                                  onChange={setDraft}
                                  aria-label={`Monthly budget for ${c.name}`}
                                />
                              </div>
                              <Button type="submit" size="sm" variant="primary" loading={save.isPending}>
                                {trl("Save")}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setEditing(null)}
                              >
                                {trl("Cancel")}
                              </Button>
                            </form>
                          ) : line ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!canWrite}
                              onClick={() => {
                                setDraft(BigInt(line.budgetMinor));
                                setEditing(c.id);
                              }}
                              aria-label={`Change budget for ${c.name}`}
                            >
                              <span className="tnum">
                                {fmt(line.spentMinor, currency)} of {fmt(line.availableMinor, currency)}
                              </span>
                            </Button>
                          ) : canWrite ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setDraft(typical ? BigInt(typical.typicalMinor) : null);
                                setEditing(c.id);
                              }}
                            >
                              {trl("Set budget")}
                            </Button>
                          ) : null}
                        </div>

                        {line ? (
                          <div className="mt-2.5">
                            <ProgressBar
                              value={line.ratio}
                              tone={line.status}
                              label={`${c.name}: ${fmt(line.spentMinor, currency)} spent of ${fmt(line.availableMinor, currency)}, ${
                                line.status === "over"
                                  ? "over budget"
                                  : line.status === "warning"
                                    ? "nearly used"
                                    : "on track"
                              }`}
                            />
                            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              {BigInt(line.remainingMinor) >= 0n ? (
                                <span>
                                  <MoneyText minor={line.remainingMinor} currency={currency} tone="plain" />{" "}
                                  left
                                </span>
                              ) : (
                                <span className="text-danger">
                                  Over by{" "}
                                  <MoneyText
                                    minor={-BigInt(line.remainingMinor)}
                                    currency={currency}
                                    tone="plain"
                                  />
                                </span>
                              )}
                              {BigInt(line.rolledInMinor) > 0n ? (
                                <span>incl. {fmt(BigInt(line.rolledInMinor), currency)} carried over</span>
                              ) : null}
                              {BigInt(line.billsReservedMinor) > 0n ? (
                                <span>
                                  {fmt(BigInt(line.billsReservedMinor), currency)} for unpaid bills →{" "}
                                  <strong className={BigInt(line.freeMinor) < 0n ? "text-danger" : ""}>
                                    {fmt(BigInt(line.freeMinor), currency)} free
                                  </strong>
                                </span>
                              ) : null}
                              {line.suggestedDailyMinor !== null && BigInt(line.suggestedDailyMinor) > 0n ? (
                                <span>about {fmt(BigInt(line.suggestedDailyMinor), currency)} a day</span>
                              ) : null}
                            </p>
                            {canWrite ? (
                              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                                <label
                                  htmlFor={`roll-${c.id}`}
                                  className="flex min-h-9 cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                                >
                                  <Switch
                                    id={`roll-${c.id}`}
                                    checked={line.rolloverEnabled}
                                    onCheckedChange={(v) => rollover.mutate({ categoryId: c.id, enabled: v })}
                                    aria-label={`Carry unused ${c.name} money into next month`}
                                  />
                                  Carry unused money forward
                                </label>
                                <Button size="sm" variant="ghost" onClick={() => setMoving(c.id)}>
                                  <ArrowRightLeft aria-hidden="true" /> Move budget
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        ) : carriedOnly ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {fmt(BigInt(carriedOnly.carriedMinor), currency)} is carried in, but no budget is
                            set this month.
                          </p>
                        ) : typical && canWrite ? (
                          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Lightbulb className="size-3.5" aria-hidden="true" /> You usually spend about{" "}
                            {fmt(BigInt(typical.typicalMinor), currency)} here.
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </CardBody>
            </Card>
          )}

          {suggestions.length > 0 && canWrite ? (
            <Card className="mt-5">
              <CardBody>
                <h2 className="text-sm font-semibold">{trl("Where a budget would help")}</h2>
                <p className="text-xs text-muted-foreground">
                  {trl("Categories you usually spend in that have no budget this month.")}
                </p>
                <ul className="mt-2 divide-y divide-border">
                  {suggestions.map((s) => {
                    const c = expenseCats.find((x) => x.id === s.categoryId);
                    if (!c) return null;
                    return (
                      <li
                        key={s.categoryId}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                      >
                        <span className="flex items-center gap-2.5 text-sm">
                          <span
                            className="flex size-7 items-center justify-center rounded-md text-white"
                            style={{ background: c.color }}
                            aria-hidden="true"
                          >
                            <CatIcon icon={c.icon} />
                          </span>
                          <span>
                            {c.name}
                            <span className="block text-xs text-muted-foreground">
                              usually about {fmt(BigInt(s.typicalMinor), currency)} a month
                            </span>
                          </span>
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={save.isPending}
                          onClick={() =>
                            save.mutate({ categoryId: s.categoryId, amountMinor: s.typicalMinor })
                          }
                        >
                          Budget {fmt(BigInt(s.typicalMinor), currency)}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </CardBody>
            </Card>
          ) : null}

          {d.unbudgeted.length > 0 ? (
            <Card className="mt-5">
              <CardBody>
                <h2 className="text-sm font-semibold">{trl("Spent without a budget")}</h2>
                <ul className="mt-2 divide-y divide-border text-sm">
                  {d.unbudgeted.map((u) => (
                    <li key={u.categoryId ?? "none"} className="flex items-center justify-between gap-3 py-2">
                      <span className="flex items-center gap-2">
                        {u.categoryId ? (
                          <span
                            className="size-2.5 rounded-full"
                            style={{ background: catColor(u.categoryId) }}
                            aria-hidden="true"
                          />
                        ) : null}
                        {u.categoryId ? (
                          catName(u.categoryId)
                        ) : (
                          <Link className="text-primary-text underline" to="/transactions?category=none">
                            {trl("Uncategorised")}
                          </Link>
                        )}
                      </span>
                      <span className="tnum">{fmt(BigInt(u.spentMinor), currency)}</span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          ) : null}
        </>
      ) : null}

      <Dialog open={!!moving} onOpenChange={(o) => !o && setMoving(null)}>
        <DialogContent
          title={trl("Move budget")}
          description={trl("Shift some of this month's budget from one category to another.")}
          side="right"
        >
          {moving ? (
            <MoveForm
              month={month}
              fromId={moving}
              lines={d?.lines ?? []}
              categories={expenseCats.map((c) => ({ id: c.id, name: c.name }))}
              currency={currency}
              onDone={() => {
                setMoving(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MoveForm({
  month,
  fromId,
  lines,
  categories,
  currency,
  onDone,
}: {
  month: string;
  fromId: string;
  lines: Line[];
  categories: { id: string; name: string }[];
  currency: string;
  onDone: () => void;
}) {
  const from = lines.find((l) => l.categoryId === fromId);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api("/api/budgets/move", { method: "POST", body }),
    onSuccess: () => {
      toast.success("Moved");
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
        if (!to) return setError("Choose where it goes");
        if (!amount || amount <= 0n) return setError("Enter an amount above zero");
        setError(undefined);
        save.mutate({ month, fromCategoryId: fromId, toCategoryId: to, amountMinor: amount.toString() });
      }}
    >
      <p className="text-sm text-muted-foreground">
        From <strong>{categories.find((c) => c.id === fromId)?.name}</strong>, which has{" "}
        {fmt(BigInt(from?.budgetMinor ?? "0"), currency)} budgeted.
      </p>
      <Field label={trl("Move to")}>
        {(p) => (
          <Select
            {...p}
            value={to}
            onValueChange={setTo}
            options={categories.filter((c) => c.id !== fromId).map((c) => ({ value: c.id, label: c.name }))}
            placeholder={trl("Choose a category")}
          />
        )}
      </Field>
      <Field label={trl("Amount")} error={error}>
        {(p) => <MoneyInput {...p} valueMinor={amount} currency={currency} onChange={setAmount} />}
      </Field>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Move")}
        </Button>
      </div>
    </form>
  );
}

/** One plain sentence: how much of the month has gone against how much of the money, and what a day allows. */
function PaceLine({
  dayNo,
  daysInMonth,
  daysLeft,
  totalBudget,
  totalSpent,
  currency,
}: {
  dayNo: number;
  daysInMonth: number;
  daysLeft: number;
  totalBudget: bigint;
  totalSpent: bigint;
  currency: string;
}) {
  const timePct = Math.round((dayNo / daysInMonth) * 100);
  const moneyPct = Math.round(Number((totalSpent * 1000n) / totalBudget) / 10);
  const left = totalBudget - totalSpent;
  const perDay = left > 0n ? left / BigInt(daysLeft) : 0n;
  const ahead = moneyPct - timePct;
  const tone = left < 0n ? "over" : ahead > 10 ? "warning" : "ok";
  return (
    <Card className="mb-5 p-4" data-section="budget-pace">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          {left < 0n
            ? "You are over budget for the month."
            : ahead > 10
              ? "You are spending faster than the month is passing."
              : ahead < -10
                ? "You are spending slower than the month is passing."
                : "You are spending in step with the month."}
        </p>
        <span className="tnum text-xs text-muted-foreground">
          Day {dayNo} of {daysInMonth}
        </span>
      </div>
      <div className="mt-3 space-y-2">
        <div>
          <div className="mb-1 flex justify-between text-xs text-muted-foreground">
            <span>{trl("Time gone")}</span>
            <span className="tnum">{timePct}%</span>
          </div>
          <ProgressBar value={timePct / 100} tone="ok" label={`${timePct}% of the month has passed`} />
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs text-muted-foreground">
            <span>{trl("Budget used")}</span>
            <span className="tnum">{moneyPct}%</span>
          </div>
          <ProgressBar
            value={Math.min(1, moneyPct / 100)}
            tone={tone}
            label={`${moneyPct}% of the budget is spent`}
          />
        </div>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">
        {left >= 0n
          ? `${fmt(left, currency)} left, which is about ${fmt(perDay, currency)} a day for the ${daysLeft} days to go.`
          : `${fmt(-left, currency)} over. Move money between categories, or hold back until next month.`}
      </p>
    </Card>
  );
}
