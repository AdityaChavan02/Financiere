import { IsoDateString } from "@financer/core";
import { useState } from "react";
import { MoneyInput } from "@/components/money";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { minorToInputText } from "@/lib/money";
import { errorMessage, useAccounts, useCategories, useMoneyMutation } from "@/lib/queries";
import type { Transaction } from "@/lib/types";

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
  const categories = useCategories();
  const activeAccounts = (accounts.data ?? []).filter((a) => !a.archived || a.id === initial?.accountId);
  // the user's choice, if any; otherwise the account in context, otherwise the first one once the list has loaded
  const [chosenAccountId, setAccountId] = useState(initial?.accountId ?? "");
  const accountId = chosenAccountId || defaultAccountId || activeAccounts[0]?.id || "";
  const currency = activeAccounts.find((a) => a.id === accountId)?.currency ?? "INR";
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
            },
          })
        : api("/api/transactions", { method: "POST", body }),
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
      { accountId, postedOn, amountMinor: signed.toString(), payee, memo, categoryId: categoryId || null },
      {
        onSuccess: onDone,
        onError: (err) => setFormError(errorMessage(err)),
      },
    );
  }

  const catOptions = (categories.data ?? [])
    .filter((c) => c.kind !== "transfer")
    .map((c) => ({
      value: c.id,
      label: c.name,
      adornment: (
        <span className="size-2.5 rounded-full" style={{ background: c.color }} aria-hidden="true" />
      ),
    }));

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Account" required error={errors.accountId}>
        {(p) => (
          <Select
            {...p}
            value={accountId}
            onValueChange={setAccountId}
            disabled={!!initial}
            options={activeAccounts.map((a) => ({ value: a.id, label: a.name }))}
            placeholder="Choose an account"
          />
        )}
      </Field>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Type</legend>
        <div
          className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1"
          role="radiogroup"
          aria-label="Money out or in"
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

      <Field label="Amount" required error={errors.amount}>
        {(p) => <MoneyInput {...p} valueMinor={amount} currency={currency} onChange={setAmount} />}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" required error={errors.postedOn}>
          {(p) => <Input {...p} type="date" value={postedOn} onChange={(e) => setPostedOn(e.target.value)} />}
        </Field>
        <Field label="Category">
          {(p) => (
            <Select
              {...p}
              value={categoryId}
              onValueChange={setCategoryId}
              options={catOptions}
              allowEmpty
              emptyLabel="Uncategorised"
              placeholder="Uncategorised"
            />
          )}
        </Field>
      </div>

      <Field label="Payee or description">
        {(p) => (
          <Input
            {...p}
            value={payee}
            onChange={(e) => setPayee(e.target.value)}
            placeholder="Who was it with?"
            maxLength={200}
          />
        )}
      </Field>
      <Field label="Note" help="Optional. Only you and your household see it.">
        {(p) => <Input {...p} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={500} />}
      </Field>

      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}

      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {initial ? "Save changes" : "Add transaction"}
        </Button>
      </div>
    </form>
  );
}

export { minorToInputText };
