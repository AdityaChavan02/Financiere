import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A simple accessible select. Radix forbids an empty-string item value, so "no value" options
 * use the sentinel NONE and the wrapper maps it back to "".
 */
export const NONE = "__none__";

export interface Option {
  value: string;
  label: string;
  /** Optional leading visual (e.g. a colour dot). Decorative: the label carries the meaning. */
  adornment?: ReactNode;
}

export function Select({
  value,
  onValueChange,
  options,
  placeholder = "Choose…",
  id,
  className,
  allowEmpty,
  emptyLabel = "None",
  disabled,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: {
  value: string;
  onValueChange: (v: string) => void;
  options: Option[];
  placeholder?: string;
  id?: string;
  className?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
}) {
  return (
    <SelectPrimitive.Root
      value={value === "" ? (allowEmpty ? NONE : "") : value}
      onValueChange={(v) => onValueChange(v === NONE ? "" : v)}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        className={cn(
          "inline-flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-base text-foreground " +
            "sm:min-h-9 sm:text-sm hover:border-foreground/40 disabled:opacity-60 data-[placeholder]:text-muted-foreground " +
            "aria-[invalid=true]:border-danger cursor-pointer",
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon>
          <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-[60] max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-card shadow-pop animate-pop-in"
        >
          <SelectPrimitive.Viewport className="p-1">
            {allowEmpty ? (
              <Item value={NONE} label={emptyLabel} muted />
            ) : null}
            {options.map((o) => (
              <Item key={o.value} value={o.value} label={o.label} adornment={o.adornment} />
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

function Item({ value, label, adornment, muted }: { value: string; label: string; adornment?: ReactNode; muted?: boolean }) {
  return (
    <SelectPrimitive.Item
      value={value}
      className={cn(
        "relative flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-sm py-2 pl-8 pr-3 text-base outline-none sm:min-h-8 sm:text-sm",
        "data-[highlighted]:bg-accent data-[state=checked]:font-medium",
        muted && "text-muted-foreground",
      )}
    >
      <span className="absolute left-2 inline-flex size-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="size-4" aria-hidden="true" />
        </SelectPrimitive.ItemIndicator>
      </span>
      {adornment}
      <SelectPrimitive.ItemText>{label}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}
