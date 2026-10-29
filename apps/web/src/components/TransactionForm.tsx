import { DEFAULT_CURRENCY, IsoDateString } from "@financer/core";
import { useQuery } from "@tanstack/react-query";
import { Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { CategorySelect } from "@/components/CategorySelect";
import { MoneyInput } from "@/components/money";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Checkbox } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { minorToInputText } from "@/lib/money";
import {
  errorMessage,
  useAccounts,
  useCategories,
  useMerchants,
  useMoneyMutation,
  useTags,
} from "@/lib/queries";
import type { Transaction } from "@/lib/types";
import { useDebounced } from "@/lib/use-debounced";

import { trl } from "@/lib/i18n";
/**
 * Create or edit one transaction. The user picks "Money out" / "Money in" and types a positive
 * amount, so nobody has to remember minus signs; the API receives a signed integer in minor units.
 */
export function TransactionForm({
  initial,
  defaultAccountId,
  onDone,
}: {
  initial?: Transaction;
  defaultAccountId?: string;
  onDone: () => void;
}) {
  const accounts = useAccounts();
  const _categories = useCategories();
  const activeAccounts = (accounts.data ?? []).filter((a) => !a.archived || a.id === initial?.accountId);
  // the user's choice, if any; otherwise the account in context, otherwise the first one once the list has loaded
  const [chosenAccountId, setAccountId] = useState(initial?.accountId ?? "");
  const accountId = chosenAccountId || defaultAccountId || activeAccounts[0]?.id || "";
  const currency = activeAccounts.find((a) => a.id === accountId)?.currency ?? DEFAULT_CURRENCY;
  const [direction, setDirection] = useState<"out" | "in">(
    initial ? (BigInt(initial.amountMinor) < 0n ? "out" : "in") : "out",
  );
  const [amount, setAmount] = useState<bigint | null>(
    initial
      ? BigInt(initial.amountMinor) < 0n
        ? -BigInt(initial.amountMinor)
        : BigInt(initial.amountMinor)
      : null,
  );
  const [postedOn, setPostedOn] = useState(initial?.postedOn ?? new Date().toLocaleDateString("en-CA"));
  const [payee, setPayee] = useState(initial?.payee ?? "");
  const [memo, setMemo] = useState(initial?.memo ?? "");
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const tags = useTags();
  const debouncedPayee = useDebounced(payee, 350);
  const suggestions = useQuery({
    queryKey: ["suggest", debouncedPayee],
    queryFn: () =>
      api<{
        categories: { id: string; path: string; name: string; reason: string }[];
        tags: { id: string; name: string; reason: string }[];
      }>("/api/suggest", { query: { payee: debouncedPayee } }),
    enabled: debouncedPayee.trim().length >= 2 && !initial?.categoryId,
    staleTime: 60_000,
  });
  const merchants = useMerchants();
  const [merchantId, setMerchantId] = useState(initial?.merchantId ?? "");
  const [tagIds, setTagIds] = useState<string[]>(initial?.tagIds ?? []);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [oneTime, setOneTime] = useState(initial?.kind === "one_time");
  const [excluded, setExcluded] = useState(initial?.excluded ?? false);
  const [pending, setPending] = useState(initial?.state === "pending");
  // advanced fields stay folded away unless this transaction already uses them
  const [more, setMore] = useState(
    !!(
      initial &&
      (initial.merchantId ||
        initial.tagIds.length ||
        initial.notes ||
        initial.excluded ||
        initial.state === "pending" ||
        initial.kind !== "standard")
    ),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | undefined>();

  const save = useMoneyMutation(
    async (body: {
      accountId: string;
      postedOn: string;
      amountMinor: string;
      payee: string;
      memo: string;
      categoryId: string | null;
      merchantId: string | null;
      tagIds: string[];
      notes: string;
      kind: string;
      excluded: boolean;
      state: "pending" | "posted";
    }) =>
      initial
        ? api(`/api/transactions/${initial.id}`, {
            method: "PATCH",
            body: {
              postedOn: body.postedOn,
              amountMinor: body.amountMinor,
              payee: body.payee,
              memo: body.memo,
              categoryId: body.categoryId,
              merchantId: body.merchantId,
              tagIds: body.tagIds,
              notes: body.notes,
              kind: body.kind,
              excluded: body.excluded,
              state: body.state,
              // what was on screen when the person started: a change made meanwhile is reported, not overwritten
              expectedUpdatedAt: initial.updatedAt,
            },
          })
        : api("/api/transactions", {
            method: "POST",
            body: {
              accountId: body.accountId,
              postedOn: body.postedOn,
              amountMinor: body.amountMinor,
              payee: body.payee,
              memo: body.memo,
              categoryId: body.categoryId,
              merchantId: body.merchantId,
              tagIds: body.tagIds,
              notes: body.notes,
              kind: body.kind,
              state: body.state,
            },
          }),
    { success: initial ? "Transaction updated" : "Transaction added" },
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!accountId) next.accountId = "Choose an account";
    if (amount === null || amount === 0n) next.amount = "Enter an amount greater than zero";
    if (!IsoDateString.safeParse(postedOn).success) next.postedOn = "Choose a valid date";
    setErrors(next);
    setFormError(undefined);
    if (Object.keys(next).length > 0 || amount === null) return;
    const signed = direction === "out" ? -amount : amount;
    save.mutate(
      {
        accountId,
        postedOn,
        amountMinor: signed.toString(),
        payee,
        memo,
        categoryId: categoryId || null,
        merchantId: merchantId || null,
        tagIds,
        notes,
        kind: oneTime ? "one_time" : initial && initial.kind !== "one_time" ? initial.kind : "standard",
        excluded,
        state: pending ? "pending" : "posted",
      },
      {
        onSuccess: onDone,
        onError: (err) => setFormError(errorMessage(err)),
      },
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label={trl("Account")} required error={errors.accountId}>
        {(p) => (
          <Select
            {...p}
            value={accountId}
            onValueChange={setAccountId}
            disabled={!!initial}
            options={activeAccounts.map((a) => ({ value: a.id, label: a.name }))}
            placeholder={trl("Choose an account")}
          />
        )}
      </Field>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{trl("Type")}</legend>
        <div
          className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1"
          role="radiogroup"
          aria-label={trl("Money out or in")}
        >
          {(
            [
              ["out", "Money out"],
              ["in", "Money in"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={direction === value}
              onClick={() => setDirection(value)}
              className={`min-h-11 cursor-pointer rounded text-sm font-medium transition-colors sm:min-h-9 ${
                direction === value
                  ? "bg-card text-foreground shadow-card"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      <Field label={trl("Amount")} required error={errors.amount}>
        {(p) => <MoneyInput {...p} valueMinor={amount} currency={currency} onChange={setAmount} />}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trl("Date")} required error={errors.postedOn}>
          {(p) => <Input {...p} type="date" value={postedOn} onChange={(e) => setPostedOn(e.target.value)} />}
        </Field>
        <Field label={trl("Category")}>
          {(p) => (
            <CategorySelect
              {...p}
              value={categoryId}
              onValueChange={setCategoryId}
              kinds={direction === "in" ? ["income", "transfer"] : ["expense", "transfer"]}
              allowEmpty
              emptyLabel={trl("Uncategorised")}
              placeholder={trl("Uncategorised")}
            />
          )}
        </Field>
      </div>

      <Field label={trl("Payee or description")}>
        {(p) => (
          <Input
            {...p}
            value={payee}
            onChange={(e) => setPayee(e.target.value)}
            placeholder={trl("Who was it with?")}
            maxLength={200}
          />
        )}
      </Field>
      {suggestions.data && (suggestions.data.categories.length > 0 || suggestions.data.tags.length > 0) ? (
        <div className="-mt-2 space-y-1.5" role="group" aria-label={trl("Suggestions")}>
          {suggestions.data.categories
            .filter((c) => c.id !== categoryId)
            .slice(0, 3)
            .map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategoryId(c.id)}
                className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-2.5 text-left text-sm hover:bg-accent"
              >
                <Sparkles className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
                <span className="min-w-0 truncate">
                  Use <strong className="font-medium">{c.path}</strong>
                  <span className="text-muted-foreground"> · {c.reason}</span>
                </span>
              </button>
            ))}
          {suggestions.data.tags
            .filter((t) => !tagIds.includes(t.id))
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTagIds((ids) => [...ids, t.id])}
                className="mr-1.5 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-border px-2.5 text-xs hover:bg-accent"
              >
                <Plus className="size-3" aria-hidden="true" /> Tag {t.name}
                <span className="text-muted-foreground">({t.reason})</span>
              </button>
            ))}
        </div>
      ) : null}
      <Field label={trl("Note")} help="Optional. Only you and your household see it.">
        {(p) => <Input {...p} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={500} />}
      </Field>

      <div>
        <button
          type="button"
          className="min-h-11 cursor-pointer text-sm font-medium text-primary-text underline-offset-4 hover:underline"
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
        >
          {more ? "Hide details" : "More details: merchant, tags, notes"}
        </button>
      </div>

      {more ? (
        <div className="space-y-4 rounded-lg border border-border p-4">
          <Field label={trl("Merchant")}>
            {(p) => (
              <Select
                {...p}
                value={merchantId}
                onValueChange={setMerchantId}
                options={(merchants.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
                allowEmpty
                emptyLabel={trl("No merchant")}
                placeholder={trl("No merchant")}
              />
            )}
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{trl("Tags")}</legend>
            {(tags.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">{trl("No tags yet. Add some under Tags and merchants.")}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {(tags.data ?? []).map((t) => {
                  const on = tagIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setTagIds((ids) => (on ? ids.filter((x) => x !== t.id) : [...ids, t.id]))
                      }
                      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm transition-colors sm:min-h-9 ${
                        on
                          ? "border-primary bg-accent font-medium"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <span
                        className="size-2.5 rounded-full"
                        style={{ background: t.color }}
                        aria-hidden="true"
                      />
                      {t.name}
                    </button>
                  );
                })}
              </div>
            )}
          </fieldset>
          <Field label={trl("Notes")}>
            {(p) => (
              <Textarea
                {...p}
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={2000}
              />
            )}
          </Field>
          <label htmlFor="tx-one-time" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
            <Checkbox
              id="tx-one-time"
              checked={oneTime}
              onCheckedChange={(v) => setOneTime(v === true)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">{trl("One-off")}</span>
              <span className="block text-muted-foreground">
                {trl("Real money, but do not let it skew budgets and monthly averages (a laptop, a deposit).")}
              </span>
            </span>
          </label>
          <label htmlFor="tx-pending" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
            <Checkbox
              id="tx-pending"
              checked={pending}
              onCheckedChange={(v) => setPending(v === true)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">{trl("Not on my statement yet")}</span>
              <span className="block text-muted-foreground">
                {trl("A payment that has gone through but the bank has not posted. When the statement shows it, it is matched to this one, not added twice.")}
              </span>
            </span>
          </label>
          {initial ? (
            <label htmlFor="tx-excluded" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
              <Checkbox
                id="tx-excluded"
                checked={excluded}
                onCheckedChange={(v) => setExcluded(v === true)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">{trl("Leave out of reports")}</span>
                <span className="block text-muted-foreground">
                  {trl("Keeps the balance right but hides it from income, spending and budgets.")}
                </span>
              </span>
            </label>
          ) : null}
        </div>
      ) : null}

      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}

      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {initial ? "Save changes" : "Add transaction"}
        </Button>
      </div>
    </form>
  );
}

export { minorToInputText };
