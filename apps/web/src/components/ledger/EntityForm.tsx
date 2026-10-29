import { useState } from "react";
import { MoneyInput } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { errorMessage, useAccounts, usePeople } from "@/lib/queries";

import { trl } from "@/lib/i18n";
export interface FieldDef {
  key: string;
  label: string;
  type: "text" | "textarea" | "money" | "date" | "number" | "select" | "person" | "account";
  options?: { value: string; label: string }[];
  required?: boolean;
  help?: string;
  placeholder?: string;
  /** tucked under "More details" so the first screen stays short; never use on required fields */
  more?: boolean;
  /** for account fields: only these kinds of account are offered */
  accountKinds?: string[];
  /** for account and person fields: what "none" is called */
  emptyLabel?: string;
}

type Draft = Record<string, string | bigint | null>;

/** Form values from stored values: money arrives as a string of minor units, dates as ISO text. */
function toDraft(fields: FieldDef[], initial: Record<string, unknown>): Draft {
  const d: Draft = {};
  for (const f of fields) {
    const v = initial[f.key];
    if (f.type === "money") d[f.key] = typeof v === "string" && v !== "" ? BigInt(v) : null;
    else d[f.key] = v === null || v === undefined ? "" : String(v);
  }
  return d;
}

/** What the API expects: money as a string, empty dates and people as null, numbers as numbers. */
function toBody(fields: FieldDef[], draft: Draft): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const f of fields) {
    const v = draft[f.key];
    if (f.type === "money") body[f.key] = v === null || v === undefined ? null : String(v);
    else if (f.type === "date" || f.type === "person" || f.type === "account")
      body[f.key] = v === "" || v === null ? null : v;
    else if (f.type === "number") body[f.key] = v === "" || v === null ? undefined : Number(v);
    else body[f.key] = v ?? "";
  }
  return body;
}

/**
 * One dialog for creating or editing any ledger record. Fields are declared by the page, so every
 * register (properties, holdings, policies, funds, pending money) looks and behaves the same.
 */
export function EntityFormDialog({
  open,
  onOpenChange,
  title,
  description,
  fields,
  initial,
  currency,
  submitLabel = "Save",
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  fields: FieldDef[];
  initial: Record<string, unknown>;
  currency: string;
  submitLabel?: string;
  onSave: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description} side="right">
        {open ? (
          <Inner
            fields={fields}
            initial={initial}
            currency={currency}
            submitLabel={submitLabel}
            onSave={onSave}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Inner({
  fields,
  initial,
  currency,
  submitLabel,
  onSave,
  onDone,
}: {
  fields: FieldDef[];
  initial: Record<string, unknown>;
  currency: string;
  submitLabel: string;
  onSave: (body: Record<string, unknown>) => Promise<unknown>;
  onDone: () => void;
}) {
  const people = usePeople();
  const accounts = useAccounts();
  const [draft, setDraft] = useState<Draft>(() => toDraft(fields, initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string | bigint | null) => setDraft((d) => ({ ...d, [k]: v }));

  const main = fields.filter((f) => !f.more || f.required);
  const extra = fields.filter((f) => f.more && !f.required);
  // open the extras when editing something that already has values there
  const extraFilled = extra.some((f) => {
    const v = initial[f.key];
    return v !== null && v !== undefined && v !== "";
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const missing: Record<string, string> = {};
    for (const f of fields) {
      const v = draft[f.key];
      if (f.required && (v === "" || v === null || v === undefined)) missing[f.key] = `${f.label} is needed`;
    }
    setErrors(missing);
    setFormError(undefined);
    if (Object.keys(missing).length > 0) return;
    setBusy(true);
    try {
      await onSave(toBody(fields, draft));
      onDone();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      {main.map(renderField)}
      {extra.length > 0 ? (
        <details open={extraFilled} className="group rounded-md border border-border">
          <summary className="min-h-11 cursor-pointer list-none px-3 py-2.5 text-sm font-medium marker:hidden">
            More details
            <span className="ml-2 font-normal text-muted-foreground group-open:hidden">
              {extra.length} optional
            </span>
          </summary>
          <div className="space-y-4 border-t border-border p-3">{extra.map(renderField)}</div>
        </details>
      ) : null}
      {formError ? (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );

  function renderField(f: FieldDef) {
    return (
      <Field key={f.key} label={f.label} help={f.help} required={f.required} error={errors[f.key]}>
        {(p) => {
          const v = draft[f.key];
          switch (f.type) {
            case "money":
              return (
                <MoneyInput
                  {...p}
                  valueMinor={typeof v === "bigint" ? v : null}
                  currency={currency}
                  onChange={(m) => set(f.key, m)}
                />
              );
            case "date":
              return (
                <Input
                  {...p}
                  type="date"
                  value={String(v ?? "")}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              );
            case "number":
              return (
                <Input
                  {...p}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={String(v ?? "")}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              );
            case "textarea":
              return (
                <Textarea
                  {...p}
                  value={String(v ?? "")}
                  onChange={(e) => set(f.key, e.target.value)}
                  maxLength={1000}
                />
              );
            case "select":
              return (
                <Select
                  {...p}
                  value={String(v ?? "")}
                  onValueChange={(x) => set(f.key, x)}
                  options={f.options ?? []}
                />
              );
            case "person":
              return (
                <Select
                  {...p}
                  value={String(v ?? "")}
                  onValueChange={(x) => set(f.key, x)}
                  allowEmpty
                  emptyLabel={trl("Nobody in particular")}
                  options={(people.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
                />
              );
            case "account":
              return (
                <Select
                  {...p}
                  value={String(v ?? "")}
                  onValueChange={(x) => set(f.key, x)}
                  allowEmpty
                  emptyLabel={f.emptyLabel ?? "No, it is only recorded here"}
                  options={(accounts.data ?? [])
                    .filter((x) => !x.archived && (!f.accountKinds || f.accountKinds.includes(x.kind)))
                    .map((x) => ({ value: x.id, label: x.name }))}
                />
              );
            default:
              return (
                <Input
                  {...p}
                  value={String(v ?? "")}
                  placeholder={f.placeholder}
                  onChange={(e) => set(f.key, e.target.value)}
                  maxLength={300}
                />
              );
          }
        }}
      </Field>
    );
  }
}
