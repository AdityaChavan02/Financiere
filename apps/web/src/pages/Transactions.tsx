import { DEFAULT_CURRENCY } from "@financer/core";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Download, ListChecks, Plus, Receipt, Search, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { CategorySelect } from "@/components/CategorySelect";
import { CatIcon } from "@/components/CatIcon";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { RefundReview } from "@/components/RefundReview";
import { TransactionExtras } from "@/components/TransactionExtras";
import { TransactionForm } from "@/components/TransactionForm";
import { LinkTransferPanel, TransferReviewDialog } from "@/components/TransferReview";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/form";
import { Checkbox } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { ApiError, api, download } from "@/lib/api";
import { buildTree } from "@/lib/category-tree";
import { dateLabel } from "@/lib/money";
import { errorMessage, fetchTransactions, useAccounts, useCategories, useMoneyMutation } from "@/lib/queries";
import type { Transaction } from "@/lib/types";

import { trl } from "@/lib/i18n";
export function TransactionsPage() {
  const [params, setParams] = useSearchParams();
  const accounts = useAccounts();
  const categories = useCategories();
  const qc = useQueryClient();
  const [reviewing, setReviewing] = useState(false);
  const pending = useQuery({
    queryKey: ["transfers", "count"],
    queryFn: () => api<{ pendingCount: number }>("/api/transfers", { query: { status: "pending" } }),
  });

  const accountId = params.get("account") ?? "";
  const categoryId = params.get("category") ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const [searchText, setSearchText] = useState(params.get("q") ?? "");
  const q = params.get("q") ?? "";

  const [editing, setEditing] = useState<Transaction | null>(null);
  const [creating, setCreating] = useState(params.get("new") === "1");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<Transaction | null>(null);

  // debounce the search box so we do not query on every keystroke
  useEffect(() => {
    const t = setTimeout(() => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (searchText) next.set("q", searchText);
          else next.delete("q");
          return next;
        },
        { replace: true },
      );
    }, 300);
    return () => clearTimeout(t);
  }, [searchText, setParams]);

  const filters = useMemo(
    () => ({
      accountId: accountId || undefined,
      categoryId: categoryId || undefined,
      from: from || undefined,
      to: to || undefined,
      q: q || undefined,
    }),
    [accountId, categoryId, from, to, q],
  );

  const list = useInfiniteQuery({
    queryKey: ["transactions", filters],
    queryFn: ({ pageParam }) => fetchTransactions(filters, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const rows = list.data?.pages.flatMap((p) => p.transactions) ?? [];
  const tree = useMemo(() => buildTree(categories.data ?? []), [categories.data]);
  const catById = tree.byId;
  const acctById = new Map((accounts.data ?? []).map((a) => [a.id, a]));
  const currencyOf = (t: Transaction) => acctById.get(t.accountId)?.currency ?? DEFAULT_CURRENCY;

  const setFilter = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        next.delete("new");
        return next;
      },
      { replace: true },
    );

  const recategorize = useMoneyMutation(
    (v: { ids: string[]; categoryId: string | null }) =>
      api("/api/transactions/bulk-categorize", { method: "POST", body: v }),
    { success: "Category updated" },
  );
  // putting back what a delete removed, as it was (kept for 30 days on the server)
  const restore = useMoneyMutation((undoId: string) => api("/api/transactions/undo-delete", { method: "POST", body: { undoId } }), {
    success: "Put back",
  });
  const remove = useMoneyMutation(
    (id: string) => api<{ undoId: string | null; hadFile: boolean }>(`/api/transactions/${id}`, { method: "DELETE" }),
    {
      // the message is shown by onDeleted below, because it depends on whether the delete can be undone
    },
  );
  // everything the app knows (what you chose before, your rules, the dictionary, your history) over what is still blank
  const categoriseRest = useMoneyMutation(() =>
    api<{ categorised: number }>("/api/transactions/auto-categorise", { method: "POST", body: {} }),
  );
  const applyRules = useMoneyMutation(() =>
    api<{ categorized: number }>("/api/transactions/apply-rules", { method: "POST", body: {} }),
  );

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const exportParams = new URLSearchParams();
  if (accountId) exportParams.set("accountId", accountId);
  if (from) exportParams.set("from", from);
  if (to) exportParams.set("to", to);

  return (
    <>
      <PageHeader
        title={trl("Transactions")}
        description={rows.length > 0 ? `${rows.length}${list.hasNextPage ? "+" : ""} shown` : undefined}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() =>
                applyRules.mutate(undefined, {
                  onSuccess: (r) =>
                    toast.success(`${(r as { categorized: number }).categorized} categorised by your rules`),
                })
              }
              loading={applyRules.isPending}
            >
              <Sparkles aria-hidden="true" /> Apply rules
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                categoriseRest.mutate(undefined, {
                  onSuccess: (r) => {
                    const n = (r as { categorised: number }).categorised;
                    toast.success(
                      n === 0
                        ? "Nothing more could be categorised with what the app knows."
                        : `${n} categorised from what you chose before, your rules and your history. Check the ones marked as guesses.`,
                    );
                  },
                })
              }
              loading={categoriseRest.isPending}
            >
              <ListChecks aria-hidden="true" /> Categorise the rest
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                void download(
                  `/api/export/transactions.csv?${exportParams}`,
                  "financer-transactions.csv",
                ).catch((e) => toast.error(errorMessage(e)))
              }
            >
              <Download aria-hidden="true" /> Export
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> Add
            </Button>
          </>
        }
      />

      <RefundReview canWrite />

      {(pending.data?.pendingCount ?? 0) > 0 ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-primary-soft px-4 py-3 text-sm">
          <p>
            <strong>{pending.data?.pendingCount}</strong> possible transfer
            {pending.data?.pendingCount === 1 ? "" : "s"} between your accounts{" "}
            {pending.data?.pendingCount === 1 ? "is" : "are"} waiting for a yes or no.
          </p>
          <Button size="sm" variant="primary" onClick={() => setReviewing(true)}>
            {trl("Review them")}
          </Button>
        </div>
      ) : null}
      <TransferReviewDialog open={reviewing} onOpenChange={setReviewing} />

      {/* filters */}
      <Card className="mb-4 p-3">
        <form
          role="search"
          aria-label={trl("Filter transactions")}
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
          onSubmit={(e) => e.preventDefault()}
        >
          <div className="relative lg:col-span-2">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label={trl("Search payee or note")}
              type="search"
              placeholder={trl("Search payee or note")}
              className="pl-9"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>
          <Select
            aria-label={trl("Account")}
            value={accountId}
            onValueChange={(v) => setFilter("account", v)}
            options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
            allowEmpty
            emptyLabel={trl("All accounts")}
            placeholder={trl("All accounts")}
          />
          <CategorySelect
            aria-label={trl("Category")}
            value={categoryId}
            onValueChange={(v) => setFilter("category", v)}
            extra={[{ value: "none", label: "Needs a category" }]}
            allowEmpty
            emptyLabel={trl("All categories")}
            placeholder={trl("All categories")}
          />
          <div className="grid grid-cols-2 gap-2 sm:col-span-2">
            <Input
              aria-label={trl("From date")}
              type="date"
              value={from}
              onChange={(e) => setFilter("from", e.target.value)}
            />
            <Input
              aria-label={trl("To date")}
              type="date"
              value={to}
              onChange={(e) => setFilter("to", e.target.value)}
            />
          </div>
        </form>
      </Card>

      {/* bulk bar */}
      {selected.size > 0 ? (
        <div
          role="region"
          aria-label={trl("Bulk actions")}
          className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-primary-soft px-4 py-2.5"
        >
          <span className="text-sm font-medium">{selected.size} selected</span>
          <div className="w-56">
            <CategorySelect
              aria-label={trl("Set category for selected")}
              value=""
              onValueChange={(v) =>
                recategorize.mutate(
                  { ids: [...selected], categoryId: v || null },
                  { onSuccess: () => setSelected(new Set()) },
                )
              }
              kinds={["income", "expense"]}
              placeholder={trl("Set category…")}
            />
          </div>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            {trl("Clear selection")}
          </Button>
        </div>
      ) : null}

      <Card>
        {list.isPending ? (
          <div className="space-y-2 p-4" role="status" aria-label={trl("Loading transactions")}>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : list.isError ? (
          <EmptyState
            icon={<Receipt />}
            title={trl("Could not load transactions")}
            description={errorMessage(list.error)}
            action={<Button onClick={() => list.refetch()}>{trl("Try again")}</Button>}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Receipt />}
            title={
              q || accountId || categoryId || from || to
                ? trl("No transactions match these filters")
                : trl("No transactions yet")
            }
            description={
              q || accountId || categoryId || from || to
                ? "Try clearing a filter."
                : "Add one by hand, or import a bank statement to bring in months at once."
            }
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" /> Add a transaction
              </Button>
            }
          />
        ) : (
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">{trl("Transactions, newest first")}</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="w-12 py-3 pl-4">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={toggleAll}
                      aria-label={trl("Select all shown transactions")}
                    />
                  </th>
                  <th scope="col" className="py-3 pr-3 font-medium">
                    {trl("Date")}
                  </th>
                  <th scope="col" className="py-3 pr-3 font-medium">
                    {trl("Payee")}
                  </th>
                  <th scope="col" className="hidden py-3 pr-3 font-medium md:table-cell">
                    {trl("Account")}
                  </th>
                  <th scope="col" className="py-3 pr-3 font-medium">
                    {trl("Category")}
                  </th>
                  <th scope="col" className="py-3 pr-4 text-right font-medium">
                    {trl("Amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const cat = t.categoryId ? catById.get(t.categoryId) : undefined;
                  return (
                    <tr
                      key={t.id}
                      className="border-b border-border/60 last:border-0 hover:bg-accent/50"
                      aria-selected={selected.has(t.id)}
                    >
                      <td className="py-2 pl-4">
                        <Checkbox
                          checked={selected.has(t.id)}
                          onCheckedChange={() => toggle(t.id)}
                          aria-label={`Select ${t.payeeClean || t.payee || "transaction"} on ${dateLabel(t.postedOn)}`}
                          disabled={t.isTransfer}
                        />
                      </td>
                      <td className="tnum whitespace-nowrap py-2 pr-3 text-muted-foreground">
                        {dateLabel(t.postedOn)}
                      </td>
                      <td className="max-w-[16rem] py-2 pr-3">
                        <button
                          type="button"
                          onClick={() => setEditing(t)}
                          className="-my-1.5 block min-w-6 max-w-full cursor-pointer truncate py-1.5 text-left font-medium hover:underline"
                        >
                          {t.payeeClean || t.payee || "(no description)"}
                        </button>
                        {t.payeeClean && t.payee && t.payeeClean !== t.payee ? (
                          <span className="block truncate text-xs text-muted-foreground" title={t.payee}>
                            {t.payee}
                          </span>
                        ) : t.memo ? (
                          <span className="block truncate text-xs text-muted-foreground">{t.memo}</span>
                        ) : null}
                        <TxFlags t={t} currency={currencyOf(t)} />
                      </td>
                      <td className="hidden whitespace-nowrap py-2 pr-3 text-muted-foreground md:table-cell">
                        {acctById.get(t.accountId)?.name}
                      </td>
                      <td className="py-2 pr-3">
                        {t.isTransfer ? (
                          <Badge>
                            <ArrowLeftRight className="size-3" aria-hidden="true" /> Transfer
                          </Badge>
                        ) : cat ? (
                          <span className="inline-flex items-center gap-2" title={cat.path}>
                            <span
                              className="flex size-6 shrink-0 items-center justify-center rounded-md text-white"
                              style={{ background: cat.color }}
                              aria-hidden="true"
                            >
                              <CatIcon icon={cat.icon} />
                            </span>
                            {cat.name}
                            {t.categorizedBy === "rule" ? (
                              <span className="text-xs text-muted-foreground" title={trl("Set by one of your rules. Change it and the rule will leave this one alone.")}>
                                {trl("by a rule")}
                              </span>
                            ) : null}
                            {t.categorizedBy === "user" ? (
                              <span className="text-xs text-muted-foreground" title={trl("You chose this category. Rules and imports will not change it.")}>
                                {trl("you chose")}
                              </span>
                            ) : null}
                            {t.categorizedBy === "learned" ? (
                              <span className="text-xs text-muted-foreground" title="Put here because you chose this category for the same payee. Change it and it is yours.">
                                same payee
                              </span>
                            ) : null}
                            {t.categorizedBy === "dictionary" ? (
                              <span className="text-xs text-muted-foreground" title="This payee is usually in this category. Change it and it is yours.">
                                automatic
                              </span>
                            ) : null}
                            {t.categorizedBy === "model" || t.categorizedBy === "keyword" ? (
                              <span
                                className="rounded-sm bg-warning-soft px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warning"
                                title={trl("Chosen from the categories you already use for similar lines. Check it, and correct it if it is wrong.")}
                              >
                                {trl("Guess")}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <CategorySelect
                            aria-label={`Assign category for ${t.payeeClean || t.payee || "transaction"}`}
                            value=""
                            onValueChange={(categoryId) =>
                              recategorize.mutate({ ids: [t.id], categoryId: categoryId || null })
                            }
                            kinds={[BigInt(t.amountMinor) > 0n ? "income" : "expense"]}
                            placeholder={trl("Needs a category")}
                            disabled={recategorize.isPending}
                            className="!min-h-8 !w-auto !gap-1 !rounded-full !border-0 !bg-warning-soft !px-2.5 !text-xs !text-warning hover:!border-0"
                          />
                        )}
                      </td>
                      <td className="py-2 pr-4 text-right">
                        <MoneyText minor={t.amountMinor} currency={currencyOf(t)} noSign />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {/* phones: a plain list, amount always visible, no sideways scrolling */}
        {rows.length > 0 ? (
          <ul className="divide-y divide-border md:hidden" aria-label={trl("Transactions, newest first")}>
            {rows.map((t) => {
              const cat = t.categoryId ? catById.get(t.categoryId) : undefined;
              return (
                <li key={`m-${t.id}`} className="flex items-center gap-3 px-4 py-3">
                  <Checkbox
                    checked={selected.has(t.id)}
                    onCheckedChange={() => toggle(t.id)}
                    aria-label={`Select ${t.payeeClean || t.payee || "transaction"} on ${dateLabel(t.postedOn)}`}
                    disabled={t.isTransfer}
                  />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setEditing(t)}
                      className="-my-0.5 block w-full cursor-pointer truncate py-0.5 text-left text-sm font-medium"
                    >
                      {t.payeeClean || t.payee || "(no description)"}
                    </button>
                    <span className="block truncate text-xs text-muted-foreground">
                      {dateLabel(t.postedOn)}
                    </span>
                    {t.isTransfer ? (
                      <span className="block truncate text-xs text-muted-foreground">{trl("Transfer")}</span>
                    ) : cat ? (
                      <span className="block truncate text-xs text-muted-foreground">{cat.name}</span>
                    ) : (
                      <CategorySelect
                        aria-label={`Assign category for ${t.payeeClean || t.payee || "transaction"}`}
                        value=""
                        onValueChange={(categoryId) =>
                          recategorize.mutate({ ids: [t.id], categoryId: categoryId || null })
                        }
                        kinds={[BigInt(t.amountMinor) > 0n ? "income" : "expense"]}
                        placeholder={trl("Needs a category · choose")}
                        disabled={recategorize.isPending}
                        className="!min-h-8 !w-auto !justify-start !border-0 !bg-transparent !p-0 !text-xs !text-warning hover:!border-0"
                      />
                    )}
                    <TxFlags t={t} currency={currencyOf(t)} />
                  </div>
                  <MoneyText minor={t.amountMinor} currency={currencyOf(t)} noSign />
                </li>
              );
            })}
          </ul>
        ) : null}
        {list.hasNextPage ? (
          <div className="flex justify-center border-t border-border p-3">
            <Button
              variant="secondary"
              onClick={() => list.fetchNextPage()}
              loading={list.isFetchingNextPage}
            >
              {trl("Load more")}
            </Button>
          </div>
        ) : null}
      </Card>

      {/* create */}
      <Dialog
        open={creating}
        onOpenChange={(o) => {
          setCreating(o);
          if (!o && params.get("new")) setFilter("new", "");
        }}
      >
        <DialogContent
          title={trl("Add a transaction")}
          description={trl("Record money you spent or received.")}
          side="right"
        >
          <TransactionForm defaultAccountId={accountId || undefined} onDone={() => setCreating(false)} />
        </DialogContent>
      </Dialog>

      {/* edit */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={trl("Edit transaction")} side="right">
          {editing ? (
            <>
              <TransactionForm initial={editing} onDone={() => setEditing(null)} />
              <TransactionExtras tx={editing} currency={currencyOf(editing)} />
              <div className="mt-6 border-t border-border pt-5">
                <LinkTransferPanel tx={editing} currency={currencyOf(editing)} />
              </div>
              <div className="mt-6 border-t border-border pt-4">
                <Button variant="ghost" className="text-danger" onClick={() => setConfirmDelete(editing)}>
                  <Trash2 aria-hidden="true" /> Delete this transaction
                </Button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmDelete}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title={trl("Delete this transaction?")}
        description={
          confirmDelete?.isTransfer
            ? "This is part of a transfer, so both sides will be deleted. You can undo it from the message that appears, for a short while."
            : "It will be removed from your accounts and reports. You can undo it from the message that appears, for a short while."
        }
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() =>
          confirmDelete &&
          remove.mutate(confirmDelete.id, {
            onSuccess: (r) => {
              setConfirmDelete(null);
              setEditing(null);
              void qc.invalidateQueries({ queryKey: ["transactions"] });
              if (r.undoId)
                toast.success("Transaction deleted", {
                  duration: 12_000,
                  action: { label: "Undo", onClick: () => restore.mutate(r.undoId as string) },
                });
              else
                toast.success(
                  r.hadFile ? "Transaction deleted. It had a file attached, so it cannot be put back." : "Transaction deleted",
                );
            },
          })
        }
      />
    </>
  );
}

// ApiError re-exported for tests that assert on message handling
export { ApiError };

/** Pending, refunded and refund-of marks: small, and always words as well as colour. */
function TxFlags({ t, currency }: { t: Transaction; currency: string }) {
  const refunded = BigInt(t.refundedMinor ?? "0");
  const refundOf = BigInt(t.refundOfMinor ?? "0");
  if (t.state !== "pending" && refunded === 0n && refundOf === 0n) return null;
  return (
    <span className="mt-0.5 flex flex-wrap gap-1">
      {t.state === "pending" ? <Badge tone="warning">{trl("Pending")}</Badge> : null}
      {refunded > 0n ? (
        <Badge tone="success">
          Refunded <MoneyText minor={refunded} currency={currency} noSign tone="plain" />
        </Badge>
      ) : null}
      {refundOf > 0n ? (
        <Badge tone="success">
          Refund of a purchase <MoneyText minor={refundOf} currency={currency} noSign tone="plain" />
        </Badge>
      ) : null}
    </span>
  );
}
