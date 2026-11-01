import { CircleAlert, CircleCheck, Link2 } from "lucide-react";
import { CategorySelect } from "@/components/CategorySelect";
import { MoneyInput, MoneyText } from "@/components/money";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Checkbox } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { dateLabel } from "@/lib/money";
import { useAccounts } from "@/lib/queries";
import type { Draft, Suggest } from "@/lib/scan/drafts";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
const FREQ = [
  { value: "monthly", label: "Every month" },
  { value: "quarterly", label: "Every three months" },
  { value: "semiannual", label: "Every six months" },
  { value: "annual", label: "Every year" },
  { value: "single", label: "Once" },
];
const POLICY_KINDS = ["health", "term", "life", "vehicle", "home", "travel", "other"].map((k) => ({
  value: k,
  label: k[0]?.toUpperCase() + k.slice(1),
}));

/** The record a document will become, as a form: every field can be corrected before anything is saved. */
export function DraftForm({
  draft,
  onChange,
  currency,
  suggest,
}: {
  draft: Draft;
  onChange: (d: Draft) => void;
  currency: string;
  suggest: Suggest | null;
}) {
  const accounts = useAccounts();
  const all = (accounts.data ?? []).filter((a) => !a.archived);
  const spend = all.filter((a) => ["bank", "cash", "credit_card"].includes(a.kind));
  const reason = (id: string) => suggest?.accounts.find((a) => a.id === id)?.reason;
  const set = (patch: Partial<Record<string, unknown>>) => onChange({ ...draft, ...patch } as Draft);

  const accountField = (label: string, list = spend, required = true) => (
    <Field
      label={label}
      required={required}
      help={
        "accountId" in draft && draft.accountId && reason(draft.accountId)
          ? `Chosen because it ${reason(draft.accountId)}.`
          : undefined
      }
    >
      {(p) => (
        <Select
          {...p}
          value={"accountId" in draft ? draft.accountId : ""}
          onValueChange={(x) => set({ accountId: x })}
          allowEmpty={!required}
          emptyLabel={trl("Not tied to an account")}
          placeholder={trl("Choose an account")}
          options={list.map((a) => ({ value: a.id, label: a.last4 ? `${a.name} ····${a.last4}` : a.name }))}
        />
      )}
    </Field>
  );

  if (draft.type === "payment") {
    const d = draft;
    return (
      <div className="space-y-4">
        {d.existing ? (
          <div
            className="rounded-md border border-border bg-primary-soft p-3 text-sm"
            role="group"
            aria-label={trl("This may already be recorded")}
          >
            <p className="flex items-center gap-2 font-medium">
              <Link2 className="size-4" aria-hidden="true" /> This looks like a payment you already have
            </p>
            <p className="mt-1 text-muted-foreground">
              {d.existing.payee || "A payment"} on {dateLabel(d.existing.postedOn)} in{" "}
              {d.existing.accountName},{" "}
              <MoneyText minor={d.existing.amountMinor} currency={currency} noSign tone="plain" /> (
              {d.existing.reason}).
            </p>
            <div role="radiogroup" aria-label={trl("What to do")} className="mt-2 grid gap-1.5">
              {(
                [
                  ["attach", "Add this receipt to that payment (nothing is counted twice)"],
                  ["create", "Record it as a separate payment"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={d.mode === m}
                  onClick={() => set({ mode: m })}
                  className={cn(
                    "min-h-10 cursor-pointer rounded-md border px-3 py-1.5 text-left text-sm",
                    d.mode === m ? "border-primary bg-card font-medium" : "border-border hover:bg-accent",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <Field label={d.direction === "in" ? "Received from" : "Paid to"} required>
          {(p) => (
            <Input {...p} value={d.payee} maxLength={200} onChange={(e) => set({ payee: e.target.value })} />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trl("Amount")} required>
            {(p) => (
              <MoneyInput
                {...p}
                valueMinor={d.amountMinor}
                currency={currency}
                onChange={(m) => set({ amountMinor: m })}
              />
            )}
          </Field>
          <Field label={trl("Date")} required>
            {(p) => (
              <Input {...p} type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} />
            )}
          </Field>
        </div>
        {d.mode === "create" || !d.existing
          ? accountField(d.direction === "in" ? "Into account" : "From account")
          : null}
        <Field
          label={trl("Category")}
          help={
            suggest?.category
              ? suggest.category.source === "rule"
                ? "From one of your rules."
                : suggest.category.source === "learned"
                  ? "What you chose for this payee before."
                  : suggest.category.source === "dictionary"
                    ? "What this payee is usually."
                    : "A guess from your history and the words: check it."
              : undefined
          }
        >
          {(p) => (
            <CategorySelect
              {...p}
              value={d.categoryId}
              onValueChange={(x) => set({ categoryId: x })}
              kinds={d.direction === "in" ? ["income", "expense"] : ["expense", "transfer"]}
              allowEmpty
              emptyLabel={trl("Decide later")}
            />
          )}
        </Field>
        <Field label={trl("Notes")} help="The items and tax read from the document. Edit freely.">
          {(p) => (
            <Textarea
              {...p}
              rows={3}
              maxLength={1900}
              value={d.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          )}
        </Field>
        {d.mode === "create" || !d.existing ? (
          <label htmlFor="scan-pending" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
            <Checkbox
              id="scan-pending"
              checked={d.state === "pending"}
              onCheckedChange={(c) => set({ state: c === true ? "pending" : "posted" })}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">{trl("Not on my statement yet")}</span>
              <span className="block text-muted-foreground">
                {trl("It is matched to the statement row when that arrives, not added twice.")}
              </span>
            </span>
          </label>
        ) : null}
      </div>
    );
  }

  if (draft.type === "bill") {
    const d = draft;
    return (
      <div className="space-y-4">
        {d.existing ? (
          <div
            className="rounded-md border border-border bg-primary-soft p-3 text-sm"
            role="group"
            aria-label={trl("Already tracked")}
          >
            <p className="flex items-center gap-2 font-medium">
              <Link2 className="size-4" aria-hidden="true" /> You already track {d.existing.name}
            </p>
            <label
              htmlFor="scan-update-amount"
              className="mt-2 flex min-h-10 cursor-pointer items-start gap-3"
            >
              <Checkbox
                id="scan-update-amount"
                checked={d.updateAmount}
                onCheckedChange={(c) => set({ updateAmount: c === true })}
                className="mt-0.5"
              />
              <span>{trl("Update its expected amount to this bill's amount. Otherwise nothing is added.")}</span>
            </label>
          </div>
        ) : null}
        <Field label={trl("Bill")} required>
          {(p) => (
            <Input {...p} value={d.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trl("Amount due")} required>
            {(p) => (
              <MoneyInput
                {...p}
                valueMinor={d.amountMinor}
                currency={currency}
                onChange={(m) => set({ amountMinor: m })}
              />
            )}
          </Field>
          <Field label={trl("Due on")} required>
            {(p) => (
              <Input {...p} type="date" value={d.dueOn} onChange={(e) => set({ dueOn: e.target.value })} />
            )}
          </Field>
        </div>
        <Field label={trl("How often")}>
          {(p) => (
            <Select
              {...p}
              value={d.repeat}
              onValueChange={(x) => set({ repeat: x })}
              options={[
                { value: "monthly", label: "Every month" },
                { value: "once", label: "Just this one" },
              ]}
            />
          )}
        </Field>
        {accountField("Usually paid from", spend, false)}
      </div>
    );
  }

  if (draft.type === "policy") {
    const d = draft;
    return (
      <div className="space-y-4">
        {d.existing ? (
          <p className="rounded-md bg-primary-soft p-3 text-sm">
            <Link2 className="mr-1 inline size-4" aria-hidden="true" />
            You already have {d.existing.name} with this number. Saving updates it.
          </p>
        ) : null}
        <Field label={trl("Policy name")} required>
          {(p) => <Input {...p} value={d.name} onChange={(e) => set({ name: e.target.value })} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trl("Insurer")}>
            {(p) => <Input {...p} value={d.insurer} onChange={(e) => set({ insurer: e.target.value })} />}
          </Field>
          <Field label={trl("Policy number")}>
            {(p) => <Input {...p} value={d.policyNo} onChange={(e) => set({ policyNo: e.target.value })} />}
          </Field>
          <Field label={trl("Kind")}>
            {(p) => (
              <Select {...p} value={d.kind} onValueChange={(x) => set({ kind: x })} options={POLICY_KINDS} />
            )}
          </Field>
          <Field label={trl("Nominee")}>
            {(p) => <Input {...p} value={d.nominee} onChange={(e) => set({ nominee: e.target.value })} />}
          </Field>
          <Field label={trl("Cover")}>
            {(p) => (
              <MoneyInput
                {...p}
                valueMinor={d.coverMinor}
                currency={currency}
                onChange={(m) => set({ coverMinor: m })}
              />
            )}
          </Field>
          <Field label={trl("Premium")}>
            {(p) => (
              <MoneyInput
                {...p}
                valueMinor={d.premiumMinor}
                currency={currency}
                onChange={(m) => set({ premiumMinor: m })}
              />
            )}
          </Field>
          <Field label={trl("Paid")}>
            {(p) => (
              <Select
                {...p}
                value={d.frequency}
                onValueChange={(x) => set({ frequency: x })}
                options={FREQ}
              />
            )}
          </Field>
          <Field label={trl("Next premium due")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={d.nextDueOn}
                onChange={(e) => set({ nextDueOn: e.target.value })}
              />
            )}
          </Field>
          <Field label={trl("Starts")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={d.startsOn}
                onChange={(e) => set({ startsOn: e.target.value })}
              />
            )}
          </Field>
          <Field label={trl("Ends")}>
            {(p) => (
              <Input {...p} type="date" value={d.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
            )}
          </Field>
        </div>
      </div>
    );
  }

  if (draft.type === "rental") {
    const d = draft;
    return (
      <div className="space-y-4">
        <Field label={trl("You are the")}>
          {(p) => (
            <Select
              {...p}
              value={d.side}
              onValueChange={(x) => set({ side: x })}
              options={[
                { value: "pay", label: "Tenant: you pay the rent" },
                { value: "receive", label: "Landlord: you receive the rent" },
              ]}
            />
          )}
        </Field>
        <Field label={trl("Property")} required>
          {(p) => (
            <Input {...p} value={d.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} />
          )}
        </Field>
        <Field label={trl("Address")}>
          {(p) => (
            <Input
              {...p}
              value={d.address}
              maxLength={300}
              onChange={(e) => set({ address: e.target.value })}
            />
          )}
        </Field>
        <Field label={d.side === "pay" ? "Landlord" : "Tenant"}>
          {(p) => (
            <Input {...p} value={d.counterparty} onChange={(e) => set({ counterparty: e.target.value })} />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trl("Monthly rent")} required>
            {(p) => (
              <MoneyInput
                {...p}
                valueMinor={d.rentMinor}
                currency={currency}
                onChange={(m) => set({ rentMinor: m })}
              />
            )}
          </Field>
          <Field label={trl("Security deposit")}>
            {(p) => (
              <MoneyInput
                {...p}
                valueMinor={d.depositMinor}
                currency={currency}
                onChange={(m) => set({ depositMinor: m })}
              />
            )}
          </Field>
          <Field label={trl("Maintenance a month")}>
            {(p) => (
              <MoneyInput
                {...p}
                valueMinor={d.maintenanceMinor}
                currency={currency}
                onChange={(m) => set({ maintenanceMinor: m })}
              />
            )}
          </Field>
          <Field label={trl("Rent due on day")}>
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={d.dueDay}
                onChange={(e) => set({ dueDay: e.target.value.replace(/\D/g, "").slice(0, 2) })}
              />
            )}
          </Field>
          <Field label={trl("Starts")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={d.startsOn}
                onChange={(e) => set({ startsOn: e.target.value })}
              />
            )}
          </Field>
          <Field label={trl("Ends")}>
            {(p) => (
              <Input {...p} type="date" value={d.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
            )}
          </Field>
        </div>
        {d.escalationPct ? (
          <p className="text-sm text-muted-foreground">
            The agreement allows a {d.escalationPct}% increase. It is noted here; change the rent when it
            applies.
          </p>
        ) : null}
        <label htmlFor="scan-make-bill" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <Checkbox
            id="scan-make-bill"
            checked={d.makeBill}
            onCheckedChange={(c) => set({ makeBill: c === true })}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">
              {d.side === "pay" ? "Remind me to pay the rent each month" : "Expect the rent each month"}
            </span>
            <span className="block text-muted-foreground">
              Makes a monthly {d.side === "pay" ? "bill" : "income"} that is closed when the payment appears.
            </span>
          </span>
        </label>
        {d.makeBill ? accountField("Paid from / into", spend, false) : null}
      </div>
    );
  }

  if (draft.type === "statement") {
    const d = draft;
    return (
      <div className="space-y-4">
        {accountField("Account these rows belong to", all, true)}
        <p className="text-sm">
          <strong>{d.rows.length}</strong> rows were read. Check them in the list, then save. Rows you already
          have are skipped, and ones that may be the same payment are listed for you to decide.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Field label={trl("Name this document")} required>
        {(p) => (
          <Input
            {...p}
            value={draft.title}
            maxLength={100}
            onChange={(e) => set({ title: e.target.value })}
          />
        )}
      </Field>
      <p className="text-sm text-muted-foreground">
        {draft.docType === "identity"
          ? "Identity documents are kept as they are: their numbers are not read."
          : "There was nothing here to turn into a record, so it will be filed as it is."}
      </p>
    </div>
  );
}

/** Whether the figures add up: encouraging when they do, plain about what fails when they do not. */
export function TallyNote({ status, message }: { status: "ok" | "mismatch" | "unchecked"; message: string }) {
  if (status === "unchecked") return null;
  const ok = status === "ok";
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-md px-3 py-2 text-sm",
        ok ? "bg-success-soft text-success-ink" : "bg-warning-soft text-warning",
      )}
      role={ok ? "status" : "alert"}
    >
      {ok ? (
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      ) : (
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      )}
      <span>{message}</span>
    </p>
  );
}
