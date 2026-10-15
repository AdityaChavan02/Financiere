import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { errorMessage, useCategories, useMoneyMutation } from "@/lib/queries";
import type { Category } from "@/lib/types";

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
        title="Categories"
        description="Group your spending. Rules (in the sidebar) can sort transactions into these for you."
        actions={
          <Button asChild variant="secondary">
            <Link to="/rules">
              <Sparkles aria-hidden="true" /> Open rules
            </Link>
          </Button>
        }
      />
      <CategoryList />
    </>
  );
}

function CategoryList() {
  const cats = useCategories();
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const remove = useMoneyMutation(
    (v: { id: string; moveTo: string }) =>
      api(`/api/categories/${v.id}${v.moveTo ? `?moveTo=${v.moveTo}` : ""}`, { method: "DELETE" }),
    { success: "Category deleted", extraInvalidate: ["rules"] },
  );
  const list = cats.data ?? [];

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button variant="primary" onClick={() => setEditing("new")}>
          <Plus aria-hidden="true" /> Add category
        </Button>
      </div>
      {(["expense", "income", "transfer"] as const).map((kind) => {
        const items = list.filter((c) => c.kind === kind);
        if (items.length === 0) return null;
        return (
          <section key={kind} aria-label={KIND_LABEL[kind]} className="mb-6">
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">{KIND_LABEL[kind]}</h2>
            <Card>
              <ul className="divide-y divide-border">
                {items.map((c) => (
                  <li key={c.id} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        className="size-3 shrink-0 rounded-full"
                        style={{ background: c.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm font-medium">{c.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {c.transactionCount} transaction{c.transactionCount === 1 ? "" : "s"}
                      </span>
                    </span>
                    <span className="flex shrink-0 gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Edit ${c.name}`}
                        onClick={() => setEditing(c)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete ${c.name}`}
                        onClick={() => {
                          setMoveTo("");
                          setDeleting(c);
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        );
      })}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={editing === "new" ? "Add a category" : "Edit category"} side="right">
          {editing !== null ? (
            <CategoryForm initial={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent
          title={`Delete “${deleting?.name ?? ""}”?`}
          description={
            deleting && deleting.transactionCount > 0
              ? `${deleting.transactionCount} transactions use it. Choose where they should go, or leave them uncategorised.`
              : "Nothing uses this category."
          }
        >
          <div className="space-y-4">
            {deleting && deleting.transactionCount > 0 ? (
              <Field label="Move transactions to">
                {(p) => (
                  <Select
                    {...p}
                    value={moveTo}
                    onValueChange={setMoveTo}
                    options={list
                      .filter((c) => c.id !== deleting.id)
                      .map((c) => ({ value: c.id, label: c.name }))}
                    allowEmpty
                    emptyLabel="Leave uncategorised"
                    placeholder="Leave uncategorised"
                  />
                )}
              </Field>
            ) : null}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                loading={remove.isPending}
                onClick={() =>
                  deleting &&
                  remove.mutate({ id: deleting.id, moveTo }, { onSuccess: () => setDeleting(null) })
                }
              >
                Delete category
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CategoryForm({ initial, onDone }: { initial?: Category; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<Category["kind"]>(initial?.kind ?? "expense");
  const [color, setColor] = useState(initial?.color ?? PALETTE[0] ?? "#64748b");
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
          { name: name.trim(), kind, color },
          { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) },
        );
      }}
    >
      <Field label="Name" required error={error}>
        {(p) => (
          <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
        )}
      </Field>
      <Field label="Type">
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
        <legend className="mb-1.5 text-sm font-medium">Colour</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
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
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
