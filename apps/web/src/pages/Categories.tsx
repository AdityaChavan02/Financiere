import { CATEGORY_CATALOGUE } from "@financer/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Pencil, Plus, Search, Sparkles, Trash2, Wand2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { CategorySelect } from "@/components/CategorySelect";
import { NeedsCategory } from "@/components/NeedsCategory";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { categoryIcon, ICON_CHOICES } from "@/lib/category-icons";
import { buildTree, type CategoryNode } from "@/lib/category-tree";
import { errorMessage, useCategories, useMoneyMutation } from "@/lib/queries";
import type { Category } from "@/lib/types";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
const PALETTE = [
  "#16a34a",
  "#0d9488",
  "#2563eb",
  "#4f46e5",
  "#7c3aed",
  "#c026d3",
  "#db2777",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#65a30d",
  "#64748b",
];
const KIND_LABEL = { income: "Income", expense: "Spending", transfer: "Transfers" } as const;

export function CategoriesPage() {
  return (
    <>
      <PageHeader
        title={trl("Categories")}
        description={trl("Group your money as finely as you like. Each category sits inside a bigger one, as deep as you need.")}
        actions={
          <Button asChild variant="secondary">
            <Link to="/rules">
              <Sparkles aria-hidden="true" /> Open rules
            </Link>
          </Button>
        }
      />
      <NeedsCategory />
      <CategoryTree />
    </>
  );
}

function CategoryTree() {
  const cats = useCategories();
  const qc = useQueryClient();
  const tree = useMemo(() => buildTree(cats.data ?? []), [cats.data]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ category?: Category; parentId?: string } | null>(null);
  const [deleting, setDeleting] = useState<CategoryNode | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const remove = useMoneyMutation(
    (v: { id: string; moveTo: string }) =>
      api(`/api/categories/${v.id}${v.moveTo ? `?moveTo=${v.moveTo}` : ""}`, { method: "DELETE" }),
    { success: "Category deleted", extraInvalidate: ["rules"] },
  );
  const addCatalogue = useMutation({
    mutationFn: () => api<{ added: number }>("/api/categories/catalogue", { method: "POST" }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["categories"] });
      toast.success(r.added === 0 ? "You already have all of them" : `Added ${r.added} categories`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const have = new Set((cats.data ?? []).map((c) => c.systemKey).filter(Boolean));
  const missing = CATEGORY_CATALOGUE.filter((n) => !have.has(n.key)).length;

  const needle = search.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!needle) return null;
    const hit = new Set<string>();
    for (const n of tree.flat) {
      if (n.path.toLowerCase().includes(needle) || n.words.some((w) => w.includes(needle))) {
        let cur: CategoryNode | undefined = n;
        while (cur) {
          hit.add(cur.id);
          cur = cur.parentId ? tree.byId.get(cur.parentId) : undefined;
        }
      }
    }
    return hit;
  }, [needle, tree]);

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  function renderNode(n: CategoryNode): React.ReactNode {
    if (visible && !visible.has(n.id)) return null;
    const Icon = categoryIcon(n.icon);
    const expanded = visible ? true : open.has(n.id);
    const hasKids = n.children.length > 0;
    return (
      <li key={n.id}>
        <div
          className="flex min-h-12 items-center justify-between gap-2 px-3 py-1.5 hover:bg-accent/40"
          style={{ paddingLeft: `${0.75 + n.depth * 1.25}rem` }}
        >
          <span className="flex min-w-0 items-center gap-2">
            {hasKids ? (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={`${expanded ? "Collapse" : "Expand"} ${n.name}`}
                onClick={() => toggle(n.id)}
                className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-accent"
              >
                <ChevronRight
                  className={cn("size-4 transition-transform", expanded && "rotate-90")}
                  aria-hidden="true"
                />
              </button>
            ) : (
              <span className="size-7 shrink-0" aria-hidden="true" />
            )}
            <span
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-white"
              style={{ background: n.color }}
              aria-hidden="true"
            >
              <Icon className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{n.name}</span>
              {hasKids || n.transactionCount > 0 ? (
                <span className="block text-xs text-muted-foreground">
                  {hasKids ? `${n.children.length} inside` : ""}
                  {hasKids && n.transactionCount > 0 ? " · " : ""}
                  {n.transactionCount > 0
                    ? `${n.transactionCount} transaction${n.transactionCount === 1 ? "" : "s"}`
                    : ""}
                </span>
              ) : null}
            </span>
          </span>
          <span className="flex shrink-0 gap-0.5">
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={`Add a category inside ${n.name}`}
              onClick={() => setEditing({ parentId: n.id })}
            >
              <Plus />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={`Edit ${n.name}`}
              onClick={() => setEditing({ category: n })}
            >
              <Pencil />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={`Delete ${n.name}`}
              onClick={() => {
                setMoveTo("");
                setDeleting(n);
              }}
            >
              <Trash2 />
            </Button>
          </span>
        </div>
        {hasKids && expanded ? <ul>{n.children.map(renderNode)}</ul> : null}
      </li>
    );
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label={trl("Search categories")}
            placeholder={trl("Search categories, for example petrol or school")}
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button
          variant="secondary"
          onClick={() => setOpen(new Set(tree.flat.filter((n) => n.children.length).map((n) => n.id)))}
        >
          {trl("Expand all")}
        </Button>
        <Button variant="secondary" onClick={() => setOpen(new Set())}>
          {trl("Collapse all")}
        </Button>
        {missing > 0 ? (
          <Button variant="secondary" loading={addCatalogue.isPending} onClick={() => addCatalogue.mutate()}>
            <Wand2 aria-hidden="true" /> Add {missing} suggested categories
          </Button>
        ) : null}
        <Button variant="primary" onClick={() => setEditing({})}>
          <Plus aria-hidden="true" /> Add category
        </Button>
      </div>

      {(["expense", "income", "transfer"] as const).map((kind) => {
        const roots = tree.roots.filter((r) => r.kind === kind);
        const shown = roots.filter((r) => !visible || visible.has(r.id));
        if (shown.length === 0) return null;
        return (
          <section key={kind} aria-label={KIND_LABEL[kind]} className="mb-6">
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">{KIND_LABEL[kind]}</h2>
            <Card>
              <ul className="divide-y divide-border">{shown.map(renderNode)}</ul>
            </Card>
          </section>
        );
      })}
      {visible && visible.size === 0 ? (
        <Card>
          <p className="p-8 text-center text-sm text-muted-foreground">
            Nothing matches "{search}". Add it as your own category with the button above.
          </p>
        </Card>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={editing?.category ? "Edit category" : "Add a category"} side="right">
          {editing ? (
            <CategoryForm
              initial={editing.category}
              defaultParentId={editing.parentId}
              onDone={() => setEditing(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent
          title={`Delete “${deleting?.name ?? ""}”?`}
          description={
            deleting
              ? [
                  deleting.transactionCount > 0
                    ? `${deleting.transactionCount} transactions use it. Choose where they should go, or leave them uncategorised.`
                    : "Nothing uses this category.",
                  deleting.children.length > 0
                    ? `The ${deleting.children.length} categories inside it move up to the top level.`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")
              : ""
          }
        >
          <div className="space-y-4">
            {deleting && deleting.transactionCount > 0 ? (
              <Field label={trl("Move transactions to")}>
                {(p) => (
                  <CategorySelect
                    {...p}
                    value={moveTo}
                    onValueChange={setMoveTo}
                    allowEmpty
                    emptyLabel={trl("Leave uncategorised")}
                    placeholder={trl("Leave uncategorised")}
                  />
                )}
              </Field>
            ) : null}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Cancel")}</Button>
              </DialogClose>
              <Button
                variant="danger"
                loading={remove.isPending}
                onClick={() =>
                  deleting &&
                  remove.mutate({ id: deleting.id, moveTo }, { onSuccess: () => setDeleting(null) })
                }
              >
                {trl("Delete category")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CategoryForm({
  initial,
  defaultParentId,
  onDone,
}: {
  initial?: Category;
  defaultParentId?: string;
  onDone: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<Category["kind"]>(initial?.kind ?? "expense");
  const [parentId, setParentId] = useState(initial?.parentId ?? defaultParentId ?? "");
  const [color, setColor] = useState(initial?.color ?? PALETTE[0] ?? "#64748b");
  // empty = pick from the name automatically
  const [icon, setIcon] = useState(initial?.icon && initial.icon !== "tag" ? initial.icon : "");
  const [error, setError] = useState<string | undefined>();
  const save = useMoneyMutation(
    (body: object) =>
      initial
        ? api(`/api/categories/${initial.id}`, { method: "PATCH", body })
        : api("/api/categories", { method: "POST", body }),
    { success: initial ? "Category updated" : "Category added" },
  );
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Give it a name");
        setError(undefined);
        save.mutate(
          { name: name.trim(), kind, color, parentId: parentId || null, ...(icon ? { icon } : {}) },
          { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) },
        );
      }}
    >
      <Field label={trl("Name")} required error={error}>
        {(p) => (
          <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
        )}
      </Field>
      <Field label={trl("Sits inside")} help="Leave empty for a top-level category.">
        {(p) => (
          <CategorySelect
            {...p}
            value={parentId}
            onValueChange={setParentId}
            allowEmpty
            emptyLabel={trl("Top level")}
            placeholder={trl("Top level")}
          />
        )}
      </Field>
      <Field label={trl("Type")}>
        {(p) => (
          <Select
            {...p}
            value={kind}
            onValueChange={(v) => setKind(v as Category["kind"])}
            options={[
              { value: "expense", label: "Spending" },
              { value: "income", label: "Income" },
              { value: "transfer", label: "Transfer" },
            ]}
          />
        )}
      </Field>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{trl("Icon")}</legend>
        <p className="mb-2 text-sm text-muted-foreground">
          {icon ? "Your choice." : "Chosen for you from the name. Pick one to use your own."}
        </p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={trl("Icon")}>
          <button
            type="button"
            role="radio"
            aria-checked={icon === ""}
            onClick={() => setIcon("")}
            className={cn(
              "flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-sm",
              icon === "" ? "border-primary bg-primary-soft" : "border-border hover:bg-accent",
            )}
          >
            <Wand2 className="size-4" aria-hidden="true" /> Automatic
          </button>
          {ICON_CHOICES.filter((i) => i !== "tag").map((i) => {
            const I = categoryIcon(i);
            return (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={icon === i}
                aria-label={i.replace(/-/g, " ")}
                title={i.replace(/-/g, " ")}
                onClick={() => setIcon(i)}
                className={cn(
                  "flex size-9 cursor-pointer items-center justify-center rounded-md border",
                  icon === i ? "border-primary bg-primary-soft" : "border-border hover:bg-accent",
                )}
              >
                <I className="size-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{trl("Colour")}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={trl("Colour")}>
          {PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={c}
              onClick={() => setColor(c)}
              className="size-9 cursor-pointer rounded-full border-2 transition-transform hover:scale-110"
              style={{ background: c, borderColor: color === c ? "var(--foreground)" : "transparent" }}
            />
          ))}
        </div>
      </fieldset>
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Save")}
        </Button>
      </div>
    </form>
  );
}
