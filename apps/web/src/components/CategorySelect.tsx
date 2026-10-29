import * as Popover from "@radix-ui/react-popover";
import { Command } from "cmdk";
import { Check, ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { categoryIcon } from "@/lib/category-icons";
import { buildTree } from "@/lib/category-tree";
import { useCategories } from "@/lib/queries";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
interface Extra {
  value: string;
  label: string;
}

/**
 * A searchable category picker for a tree of hundreds. Type any part of a name, a place it lives under, or
 * what a bank might call it; the full path is shown so "Other" under Travel is never confused with "Other"
 * under Health. With nothing typed, it shows the whole tree, indented.
 */
export function CategorySelect({
  value,
  onValueChange,
  kinds,
  allowEmpty,
  emptyLabel = "No category",
  placeholder = "Choose a category",
  extra,
  id,
  className,
  disabled,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: {
  value: string;
  onValueChange: (v: string) => void;
  kinds?: ("income" | "expense" | "transfer")[];
  allowEmpty?: boolean;
  emptyLabel?: string;
  placeholder?: string;
  /** pseudo-choices shown first, such as "Needs a category" */
  extra?: Extra[];
  id?: string;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
}) {
  const cats = useCategories();
  const [open, setOpen] = useState(false);
  const tree = useMemo(() => buildTree(cats.data ?? []), [cats.data]);
  const list = useMemo(() => tree.flat.filter((c) => !kinds || kinds.includes(c.kind)), [tree.flat, kinds]);
  const selected = value ? tree.byId.get(value) : undefined;
  const extraSel = extra?.find((e) => e.value === value);
  const Icon = categoryIcon(selected?.icon);

  function pick(v: string) {
    onValueChange(v);
    setOpen(false);
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          disabled={disabled}
          className={cn(
            "inline-flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-left text-base text-foreground sm:min-h-9 sm:text-sm",
            "hover:border-foreground/40 disabled:opacity-60 aria-[invalid=true]:border-danger",
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {selected ? (
              <span
                className="flex size-5 shrink-0 items-center justify-center rounded"
                style={{ background: selected.color, color: "#fff" }}
                aria-hidden="true"
              >
                <Icon className="size-3.5" />
              </span>
            ) : null}
            <span className={cn("truncate", !selected && !extraSel && "text-muted-foreground")}>
              {selected
                ? selected.path
                : (extraSel?.label ?? (allowEmpty && value === "" ? emptyLabel : placeholder))}
            </span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="z-[60] w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-border bg-card text-card-foreground shadow-pop animate-pop-in"
        >
          <Command label={trl("Categories")} loop>
            <Command.Input
              autoFocus
              placeholder={trl("Search: petrol, school, netflix...")}
              aria-label={trl("Search categories")}
              className="min-h-11 w-full border-b border-border bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
            />
            <Command.List className="max-h-72 overflow-y-auto p-1.5">
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                {trl("No category matches. You can add one from the Categories page.")}
              </Command.Empty>
              {allowEmpty ? (
                <Command.Item
                  value="__none__"
                  keywords={[emptyLabel, "none", "clear"]}
                  onSelect={() => pick("")}
                  className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm aria-selected:bg-accent"
                >
                  <span className="text-muted-foreground">{emptyLabel}</span>
                  {value === "" ? <Check className="ml-auto size-4" aria-hidden="true" /> : null}
                </Command.Item>
              ) : null}
              {(extra ?? []).map((e) => (
                <Command.Item
                  key={e.value}
                  value={`__extra_${e.value}`}
                  keywords={[e.label]}
                  onSelect={() => pick(e.value)}
                  className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm aria-selected:bg-accent"
                >
                  {e.label}
                  {value === e.value ? <Check className="ml-auto size-4" aria-hidden="true" /> : null}
                </Command.Item>
              ))}
              {list.map((c) => {
                const CIcon = categoryIcon(c.icon);
                const trail = c.path.slice(0, c.path.length - c.name.length).replace(/ > $/, "");
                return (
                  <Command.Item
                    key={c.id}
                    value={c.id}
                    keywords={[c.path, ...c.words]}
                    onSelect={() => pick(c.id)}
                    className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm aria-selected:bg-accent"
                    style={{ paddingLeft: `${0.5 + c.depth * 0.9}rem` }}
                  >
                    <span
                      className="flex size-6 shrink-0 items-center justify-center rounded"
                      style={{ background: c.color, color: "#fff" }}
                      aria-hidden="true"
                    >
                      <CIcon className="size-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate">{c.name}</span>
                      {trail ? (
                        <span className="block truncate text-xs text-muted-foreground">{trail}</span>
                      ) : null}
                    </span>
                    {value === c.id ? <Check className="ml-auto size-4 shrink-0" aria-hidden="true" /> : null}
                  </Command.Item>
                );
              })}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
