import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Sparkles, Store, Tag as TagIcon, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { errorMessage, invalidateMoney, useMerchants, useTags } from "@/lib/queries";

import { trl } from "@/lib/i18n";
const PALETTE = [
  "#e99537",
  "#4da568",
  "#6471eb",
  "#db5a54",
  "#df4e92",
  "#c44fe9",
  "#eb5429",
  "#61c9ea",
  "#805dee",
  "#6ad28a",
];

interface Item {
  id: string;
  name: string;
  color: string;
  usedCount: number;
  websiteUrl?: string;
}

/** Tags and merchants share one screen: both are short lists of named, coloured things. */
export function OrganisePage() {
  return (
    <>
      <PageHeader
        title={trl("Tags and merchants")}
        description={trl("Label transactions your own way, and group payees into the places you shop.")}
      />
      <Tabs defaultValue="tags">
        <TabsList aria-label={trl("Tags or merchants")}>
          <TabsTrigger value="tags">{trl("Tags")}</TabsTrigger>
          <TabsTrigger value="merchants">{trl("Merchants")}</TabsTrigger>
        </TabsList>
        <TabsContent value="tags" className="mt-5 outline-none">
          <Manager kind="tag" />
        </TabsContent>
        <TabsContent value="merchants" className="mt-5 outline-none">
          <Manager kind="merchant" />
        </TabsContent>
      </Tabs>
    </>
  );
}

function Manager({ kind }: { kind: "tag" | "merchant" }) {
  const qc = useQueryClient();
  const tags = useTags();
  const merchants = useMerchants();
  const query = kind === "tag" ? tags : merchants;
  const items: Item[] = (query.data ?? []) as Item[];
  const base = kind === "tag" ? "/api/tags" : "/api/merchants";
  const noun = kind === "tag" ? "tag" : "merchant";

  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState(PALETTE[0] as string);
  const [site, setSite] = useState("");
  const [error, setError] = useState<string | undefined>();

  const refresh = () => invalidateMoney(qc);
  const save = useMutation({
    mutationFn: (body: object) =>
      editing === "new" || editing === null
        ? api(base, { method: "POST", body })
        : api(`${base}/${editing.id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      await refresh();
      setEditing(null);
      toast.success("Saved");
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (item: Item) =>
      api(`${base}/${item.id}${moveTo && kind === "tag" ? `?moveTo=${moveTo}` : ""}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
      setMoveTo("");
      toast.success("Deleted");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const fromPayees = useMutation({
    mutationFn: () =>
      api<{ created: number; linked: number }>("/api/merchants/from-payees", { method: "POST", body: {} }),
    onSuccess: async (r) => {
      await refresh();
      toast.success(
        r.created === 0 ? "Nothing new to group" : `Created ${r.created}, linked ${r.linked} transactions`,
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const open = (item: Item | "new") => {
    setEditing(item);
    setError(undefined);
    if (item === "new") {
      setName("");
      setColor(PALETTE[items.length % PALETTE.length] as string);
      setSite("");
    } else {
      setName(item.name);
      setColor(item.color);
      setSite(item.websiteUrl ?? "");
    }
  };
  const Icon = kind === "tag" ? TagIcon : Store;

  return (
    <>
      <div className="mb-4 flex flex-wrap justify-end gap-2">
        {kind === "merchant" ? (
          <Button variant="secondary" loading={fromPayees.isPending} onClick={() => fromPayees.mutate()}>
            <Sparkles aria-hidden="true" /> Group repeated payees
          </Button>
        ) : null}
        <Button variant="primary" onClick={() => open("new")}>
          <Plus aria-hidden="true" /> New {noun}
        </Button>
      </div>
      <Card>
        {query.isPending ? (
          <Skeleton className="m-4 h-24" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Icon />}
            title={`No ${noun}s yet`}
            description={
              kind === "tag"
                ? "Tags cut across categories: a trip, a project, a person."
                : "Merchants group the payees you see in your statements, so you can see what each place costs you."
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {items.map((it) => (
              <li key={it.id} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    className="size-3 shrink-0 rounded-full"
                    style={{ background: it.color }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{it.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {it.usedCount} transaction{it.usedCount === 1 ? "" : "s"}
                    </span>
                  </span>
                </span>
                <span className="flex shrink-0 gap-1">
                  <Button size="icon" variant="ghost" aria-label={`Edit ${it.name}`} onClick={() => open(it)}>
                    <Pencil />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Delete ${it.name}`}
                    onClick={() => setDeleting(it)}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={editing === "new" ? `New ${noun}` : `Edit ${noun}`} side="right">
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return setError("Enter a name");
              setError(undefined);
              save.mutate(
                kind === "tag"
                  ? { name: name.trim(), color }
                  : { name: name.trim(), color, websiteUrl: site },
              );
            }}
          >
            <Field label={trl("Name")} required error={error}>
              {(p) => (
                <Input
                  {...p}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={kind === "tag" ? 40 : 100}
                  autoFocus
                />
              )}
            </Field>
            {kind === "merchant" ? (
              <Field label={trl("Website")} help="Optional.">
                {(p) => (
                  <Input
                    {...p}
                    value={site}
                    onChange={(e) => setSite(e.target.value)}
                    maxLength={200}
                    inputMode="url"
                  />
                )}
              </Field>
            ) : null}
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">{trl("Colour")}</legend>
              <div className="flex flex-wrap gap-2">
                {PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Colour ${c}`}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    className={`size-9 cursor-pointer rounded-full border-2 ${color === c ? "border-foreground" : "border-transparent"}`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Cancel")}</Button>
              </DialogClose>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {trl("Save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => {
          if (!o) {
            setDeleting(null);
            setMoveTo("");
          }
        }}
        title={`Delete ${deleting?.name ?? ""}?`}
        description={
          kind === "tag"
            ? "Transactions keep everything else; they only lose this tag unless you move them to another one below."
            : "Transactions are kept; they just no longer have this merchant."
        }
        confirmLabel="Delete"
        loading={del.isPending}
        onConfirm={() => deleting && del.mutate(deleting)}
      >
        {kind === "tag" && deleting ? (
          <div className="mt-3">
            <Select
              aria-label={trl("Move its transactions to")}
              value={moveTo}
              onValueChange={setMoveTo}
              options={items.filter((i) => i.id !== deleting.id).map((i) => ({ value: i.id, label: i.name }))}
              allowEmpty
              emptyLabel={trl("Just remove the tag")}
              placeholder={trl("Just remove the tag")}
            />
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
