import { ChevronLeft, ChevronRight, PiggyBank } from "lucide-react";
import { useState } from "react";
import { MoneyInput, MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/menu";
import { api } from "@/lib/api";
import { fmt, monthLabel } from "@/lib/money";
import { useBudgets, useCategories, useMe, useMoneyMutation } from "@/lib/queries";

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export function BudgetsPage() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("en-CA").slice(0, 7));
  const budgets = useBudgets(month);
  const cats = useCategories();
  const me = useMe();
  const currency = me.data?.household.currency ?? "INR";
  const expenseCats = (cats.data ?? []).filter((c) => c.kind === "expense");
  const lineBy = new Map((budgets.data ?? []).map((l) => [l.categoryId, l]));
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<bigint | null>(null);
  const save = useMoneyMutation(
    (v: { categoryId: string; amountMinor: string }) =>
      api("/api/budgets", { method: "PUT", body: { month, ...v } }),
    {
      success: "Budget saved",
    },
  );

  const totalBudget = (budgets.data ?? []).reduce((s, l) => s + BigInt(l.budgetMinor), 0n);
  const totalSpent = (budgets.data ?? []).reduce((s, l) => s + BigInt(l.spentMinor), 0n);

  return (
    <>
      <PageHeader
        title="Budgets"
        description="Decide what each category may use this month, then watch it."
        actions={
          <div className="flex items-center gap-1" role="group" aria-label="Month">
            <Button
              variant="secondary"
              size="icon"
              aria-label="Previous month"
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
              aria-label="Next month"
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
            >
              <ChevronRight />
            </Button>
          </div>
        }
      />

      {budgets.isPending || cats.isPending ? (
        <Skeleton className="h-64" />
      ) : expenseCats.length === 0 ? (
        <Card>
          <EmptyState
            icon={<PiggyBank />}
            title="No spending categories"
            description="Add categories first, then set a budget for each."
          />
        </Card>
      ) : (
        <>
          {totalBudget > 0n ? (
            <Card className="mb-5 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm text-muted-foreground">Overall this month</p>
                <p className="tnum text-sm">
                  <strong className="font-semibold">{fmt(totalSpent, currency)}</strong> of{" "}
                  {fmt(totalBudget, currency)}
                </p>
              </div>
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
              </div>
            </Card>
          ) : null}

          <Card>
            <CardBody className="p-0">
              <ul className="divide-y divide-border">
                {expenseCats.map((c) => {
                  const line = lineBy.get(c.id);
                  const isEditing = editing === c.id;
                  return (
                    <li key={c.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="size-3 shrink-0 rounded-full"
                            style={{ background: c.color }}
                            aria-hidden="true"
                          />
                          <span className="truncate text-sm font-medium">{c.name}</span>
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
                              Save
                            </Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                              Cancel
                            </Button>
                          </form>
                        ) : line ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setDraft(BigInt(line.budgetMinor));
                              setEditing(c.id);
                            }}
                            aria-label={`Change budget for ${c.name}`}
                          >
                            <span className="tnum">
                              {fmt(line.spentMinor, currency)} of {fmt(line.budgetMinor, currency)}
                            </span>
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setDraft(null);
                              setEditing(c.id);
                            }}
                          >
                            Set budget
                          </Button>
                        )}
                      </div>
                      {line ? (
                        <div className="mt-2.5">
                          <ProgressBar
                            value={line.ratio}
                            tone={line.status}
                            label={`${c.name}: ${fmt(line.spentMinor, currency)} spent of ${fmt(line.budgetMinor, currency)}, ${
                              line.status === "over"
                                ? "over budget"
                                : line.status === "warning"
                                  ? "nearly used"
                                  : "on track"
                            }`}
                          />
                          <p className="mt-1 text-xs text-muted-foreground">
                            {BigInt(line.remainingMinor) >= 0n ? (
                              <>
                                <MoneyText minor={line.remainingMinor} currency={currency} tone="plain" />{" "}
                                left
                              </>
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
                          </p>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </CardBody>
          </Card>
        </>
      )}
    </>
  );
}
