import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { errorMessage, useCategories, useMoneyMutation, useRules } from "@/lib/queries";
import type { Category, Rule } from "@/lib/types";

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
const OP_LABEL: Record<Rule["op"], string> = {
  contains: "contains",
  equals: "is exactly",
  starts_with: "starts with",
  regex: "matches pattern",
  gt: "is more than",
  lt: "is less than",
};

export function CategoriesPage() {
  const [tab, setTab] = useState("categories");
  return (
    <>
      <PageHeader
        title="Categories & rules"
        description="Group your spending, and let rules do the sorting for you."
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Section">
          <TabsTrigger value="categories">Categories</TabsTrigger>
          <TabsTrigger value="rules">Rules</TabsTrigger>
        </TabsList>
        <TabsContent value="categories" className="mt-5 outline-none">
          <CategoryList />
        </TabsContent>
        <TabsContent value="rules" className="mt-5 outline-none">
          <RuleList />
        </TabsContent>
      </Tabs>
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

function RuleList() {
  const rules = useRules();
  const cats = useCategories();
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const catName = new Map((cats.data ?? []).map((c) => [c.id, c]));
  const remove = useMoneyMutation((id: string) => api(`/api/rules/${id}`, { method: "DELETE" }), {
    success: "Rule deleted",
    extraInvalidate: ["rules"],
  });
  const toggle = useMoneyMutation(
    (r: Rule) => api(`/api/rules/${r.id}`, { method: "PUT", body: { ...r, active: !r.active } }),
    { extraInvalidate: ["rules"] },
  );
  const apply = useMoneyMutation(() =>
    api<{ categorized: number }>("/api/transactions/apply-rules", { method: "POST", body: {} }),
  );
  const [confirm, setConfirm] = useState<Rule | null>(null);
  const list = rules.data ?? [];

  return (
    <>
      <div className="mb-4 flex flex-wrap justify-end gap-2">
        <Button
          variant="secondary"
          loading={apply.isPending}
          onClick={() =>
            apply.mutate(undefined, {
              onSuccess: (r) =>
                toast.success(`${(r as { categorized: number }).categorized} transactions categorised`),
            })
          }
        >
          <Sparkles aria-hidden="true" /> Apply to uncategorised
        </Button>
        <Button variant="primary" onClick={() => setEditing("new")}>
          <Plus aria-hidden="true" /> Add rule
        </Button>
      </div>
      <Card>
        {list.length === 0 ? (
          <EmptyState
            icon={<Sparkles />}
            title="No rules yet"
            description="A rule says: when a payee contains “swiggy”, file it under Food. Rules run on every new transaction and import."
            action={
              <Button variant="primary" onClick={() => setEditing("new")}>
                Add your first rule
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {list.map((r) => {
              const c = catName.get(r.categoryId);
              return (
                <li
                  key={r.id}
                  className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                >
                  <span className="min-w-0 text-sm">
                    <span className="text-muted-foreground">
                      When {r.field === "amount" ? "the amount" : `the ${r.field}`} {OP_LABEL[r.op]}{" "}
                    </span>
                    <strong className="font-medium">“{r.value}”</strong>
                    <span className="text-muted-foreground"> → </span>
                    <Badge tone="primary">{c?.name ?? "Deleted category"}</Badge>
                    {!r.active ? <Badge className="ml-2">Paused</Badge> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <Switch
                      checked={r.active}
                      onCheckedChange={() => toggle.mutate(r)}
                      aria-label={`Rule for ${r.value} is ${r.active ? "on" : "paused"}`}
                    />
                    <Button size="icon" variant="ghost" aria-label="Edit rule" onClick={() => setEditing(r)}>
                      <Pencil />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Delete rule"
                      onClick={() => setConfirm(r)}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={editing === "new" ? "Add a rule" : "Edit rule"} side="right">
          {editing !== null ? (
            <RuleForm initial={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this rule?"
        description="Transactions already sorted by it keep their category."
        confirmLabel="Delete rule"
        loading={remove.isPending}
        onConfirm={() => confirm && remove.mutate(confirm.id, { onSuccess: () => setConfirm(null) })}
      />
    </>
  );
}

function RuleForm({ initial, onDone }: { initial?: Rule; onDone: () => void }) {
  const cats = useCategories();
  const [field, setField] = useState<Rule["field"]>(initial?.field ?? "payee");
  const [op, setOp] = useState<Rule["op"]>(initial?.op ?? "contains");
  const [value, setValue] = useState(initial?.value ?? "");
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [priority, setPriority] = useState(String(initial?.priority ?? 100));
  const [error, setError] = useState<string | undefined>();
  const isAmount = field === "amount";
  const save = useMoneyMutation(
    (body: object) =>
      initial
        ? api(`/api/rules/${initial.id}`, { method: "PUT", body })
        : api("/api/rules", { method: "POST", body }),
    { success: initial ? "Rule updated" : "Rule added", extraInvalidate: ["rules"] },
  );
  const textOps: Rule["op"][] = ["contains", "equals", "starts_with", "regex"];
  const amountOps: Rule["op"][] = ["gt", "lt", "equals"];

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return setError("Enter the text or amount to match");
        if (!categoryId) return setError("Choose a category");
        let v = value.trim();
        if (isAmount) {
          // the user types rupees; rules compare minor units
          const n = Number(v.replace(/,/g, ""));
          if (!Number.isFinite(n) || n < 0) return setError("Enter an amount like 5000");
          v = String(Math.round(n * 100));
        }
        setError(undefined);
        save.mutate(
          {
            field,
            op,
            value: v,
            categoryId,
            priority: Number(priority) || 100,
            active: initial?.active ?? true,
          },
          { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) },
        );
      }}
    >
      <Field label="Look at">
        {(p) => (
          <Select
            {...p}
            value={field}
            onValueChange={(v) => {
              setField(v as Rule["field"]);
              setOp(v === "amount" ? "gt" : "contains");
            }}
            options={[
              { value: "payee", label: "Payee / description" },
              { value: "memo", label: "Note" },
              { value: "amount", label: "Amount" },
            ]}
          />
        )}
      </Field>
      <Field label="Condition">
        {(p) => (
          <Select
            {...p}
            value={op}
            onValueChange={(v) => setOp(v as Rule["op"])}
            options={(isAmount ? amountOps : textOps).map((o) => ({ value: o, label: OP_LABEL[o] }))}
          />
        )}
      </Field>
      <Field
        label={isAmount ? "Amount" : "Text"}
        required
        error={error}
        help={isAmount ? "In rupees, for example 5000. Compared without the sign." : "Not case-sensitive."}
      >
        {(p) => (
          <Input
            {...p}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            inputMode={isAmount ? "decimal" : "text"}
            maxLength={200}
          />
        )}
      </Field>
      <Field label="Then use category" required>
        {(p) => (
          <Select
            {...p}
            value={categoryId}
            onValueChange={setCategoryId}
            options={(cats.data ?? [])
              .filter((c) => c.kind !== "transfer")
              .map((c) => ({ value: c.id, label: c.name }))}
            placeholder="Choose a category"
          />
        )}
      </Field>
      <Field label="Priority" help="Lower numbers are checked first. Most people leave this alone.">
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={priority}
            onChange={(e) => setPriority(e.target.value.replace(/\D/g, ""))}
          />
        )}
      </Field>
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Save rule
        </Button>
      </div>
    </form>
  );
}
