import { Field, Input } from "@/components/ui/form";
import { Switch } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { trl } from "@/lib/i18n";
import { minorToInputText, parseAmountText } from "@/lib/money";

/** The part of an action's JSON schema this form understands; anything else is shown as plain text. */
export interface PropSchema {
  type?: string | string[];
  enum?: unknown[];
  description?: string;
  format?: string;
  items?: unknown;
}
export interface ActionSchema {
  properties?: Record<string, PropSchema>;
  required?: string[];
}

/** "amountMinor" -> "Amount", "categoryId" -> "Category id": a label a person can read. */
export function fieldLabel(key: string): string {
  const base = key.replace(/Minor$/, "");
  const spaced = base.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const typeOf = (p: PropSchema): string =>
  Array.isArray(p.type) ? (p.type.find((t) => t !== "null") ?? "string") : (p.type ?? "string");

/** True when a required field still has no value, so the recipe cannot be saved half-filled. */
export function missingRequired(schema: ActionSchema | undefined, input: Record<string, unknown>): string[] {
  return (schema?.required ?? []).filter(
    (k) => input[k] === undefined || input[k] === "" || input[k] === null,
  );
}

/**
 * The fields of one recipe step, made from the action's own input schema: a box for text, a number box, a switch, a list of
 * choices, and for money (a field named ...Minor) a box in rupees that is stored in the smallest unit. Nothing is run here.
 */
export function RecipeStepFields({
  schema,
  value,
  onChange,
  currency,
}: {
  schema: ActionSchema | undefined;
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  currency: string;
}) {
  const props = Object.entries(schema?.properties ?? {});
  const required = new Set(schema?.required ?? []);
  if (props.length === 0)
    return <p className="text-xs text-muted-foreground">{trl("This step needs no details.")}</p>;
  const set = (key: string, v: unknown) => {
    const next = { ...value };
    if (v === undefined || v === "") delete next[key];
    else next[key] = v;
    onChange(next);
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {props.map(([key, p]) => {
        const label = `${fieldLabel(key)}${required.has(key) ? " *" : ""}`;
        const t = typeOf(p);
        const raw = value[key];
        if (p.enum && p.enum.length > 0)
          return (
            <Field key={key} label={label} help={p.description}>
              {(f) => (
                <Select
                  {...f}
                  value={raw === undefined ? "" : String(raw)}
                  onValueChange={(v) => set(key, v)}
                  allowEmpty={!required.has(key)}
                  options={(p.enum ?? []).map((o) => ({ value: String(o), label: String(o) }))}
                />
              )}
            </Field>
          );
        if (t === "boolean")
          return (
            <div key={key} className="flex items-center gap-2 text-sm sm:col-span-2">
              <Switch checked={raw === true} onCheckedChange={(v) => set(key, v)} aria-label={label} />
              <span aria-hidden="true">{label}</span>
            </div>
          );
        if (key.endsWith("Minor") && (t === "string" || t === "integer" || t === "number"))
          return (
            <Field key={key} label={`${label} (${currency})`} help={p.description}>
              {(f) => (
                <Input
                  {...f}
                  inputMode="decimal"
                  defaultValue={
                    typeof raw === "string" && /^\d+$/.test(raw)
                      ? minorToInputText(BigInt(raw), currency)
                      : ""
                  }
                  onChange={(e) => {
                    const m = parseAmountText(e.target.value, currency);
                    set(key, m === null ? undefined : m.toString());
                  }}
                />
              )}
            </Field>
          );
        if (t === "integer" || t === "number")
          return (
            <Field key={key} label={label} help={p.description}>
              {(f) => (
                <Input
                  {...f}
                  inputMode="decimal"
                  value={raw === undefined ? "" : String(raw)}
                  onChange={(e) => set(key, e.target.value === "" ? undefined : Number(e.target.value))}
                />
              )}
            </Field>
          );
        if (t === "array" || t === "object")
          return (
            <Field key={key} label={label} help={p.description ?? trl("Written as JSON.")}>
              {(f) => (
                <Input
                  {...f}
                  defaultValue={raw === undefined ? "" : JSON.stringify(raw)}
                  onChange={(e) => {
                    try {
                      set(key, e.target.value.trim() === "" ? undefined : JSON.parse(e.target.value));
                    } catch {
                      /* kept as typed until it parses */
                    }
                  }}
                />
              )}
            </Field>
          );
        return (
          <Field key={key} label={label} help={p.description}>
            {(f) => (
              <Input
                {...f}
                value={raw === undefined ? "" : String(raw)}
                onChange={(e) => set(key, e.target.value)}
              />
            )}
          </Field>
        );
      })}
    </div>
  );
}
