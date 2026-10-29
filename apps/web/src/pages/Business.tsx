import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, Skeleton } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
export interface BusinessSummary {
  id: string;
  name: string;
  gstin: string;
  pan: string;
  stateCode: string;
  currency: string;
  booksStart: string;
  lockThrough: string | null;
  archived: boolean;
}

export function useBusinesses() {
  return useQuery({
    queryKey: ["businesses"],
    queryFn: async () => (await api<{ businesses: BusinessSummary[] }>("/api/businesses")).businesses,
  });
}

export function BusinessListPage() {
  const list = useBusinesses();
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const isAdmin = me.data?.user.role === "owner" || me.data?.user.role === "admin";
  const items = list.data ?? [];

  return (
    <>
      <PageHeader
        title={trl("Business books")}
        description={trl("Invoices, bills, GST and proper double-entry accounts for a business you run.")}
        actions={
          isAdmin ? (
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" /> Add a business
            </Button>
          ) : null
        }
      />
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Briefcase />}
            title={trl("No business yet")}
            description={trl("Add your business to raise GST invoices, track what customers owe you, and see profit at any time.")}
            action={
              isAdmin ? (
                <Button variant="primary" onClick={() => setAdding(true)}>
                  <Plus aria-hidden="true" /> Add your business
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {items.map((b) => (
            <li key={b.id}>
              <Link to={`/business/${b.id}`} className="block rounded-lg outline-offset-2">
                <Card className="p-5 transition-colors hover:bg-accent">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold">{b.name}</h2>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {b.gstin ? `GSTIN ${b.gstin}` : "No GSTIN added"}
                      </p>
                    </div>
                    <ChevronRight className="mt-1 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    <Badge>Books from {dateLabel(b.booksStart)}</Badge>
                    {b.lockThrough ? (
                      <Badge tone="warning">Closed through {dateLabel(b.lockThrough)}</Badge>
                    ) : null}
                    {b.archived ? <Badge>{trl("Archived")}</Badge> : null}
                  </div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent title={trl("Add a business")} description={trl("You can change the details later.")} side="right">
          <AddBusinessForm onDone={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function AddBusinessForm({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [booksStart, setBooksStart] = useState(() => {
    const now = new Date();
    const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; // Indian financial year starts 1 April
    return `${fyStartYear}-04-01`;
  });
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api<{ id: string }>("/api/businesses", { method: "POST", body }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["businesses"] });
      toast.success("Business added");
      onDone();
      navigate(`/business/${r.id}`);
    },
    onError: (err) => setError(errorMessage(err)),
  });

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Enter the business name");
        setError(undefined);
        save.mutate({ name: name.trim(), gstin, pan, stateCode: gstin.slice(0, 2), booksStart });
      }}
    >
      <Field label={trl("Business name")} required error={error}>
        {(p) => (
          <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
        )}
      </Field>
      <Field label="GSTIN" help="Optional. 15 characters, like 27ABCDE1234F1Z5.">
        {(p) => (
          <Input
            {...p}
            value={gstin}
            onChange={(e) => setGstin(e.target.value.toUpperCase())}
            maxLength={15}
            autoComplete="off"
          />
        )}
      </Field>
      <Field label="PAN" help="Optional.">
        {(p) => (
          <Input
            {...p}
            value={pan}
            onChange={(e) => setPan(e.target.value.toUpperCase())}
            maxLength={10}
            autoComplete="off"
          />
        )}
      </Field>
      <Field label={trl("Books start on")} required help="Usually the first day of the financial year.">
        {(p) => (
          <Input {...p} type="date" value={booksStart} onChange={(e) => setBooksStart(e.target.value)} />
        )}
      </Field>
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Add business")}
        </Button>
      </div>
    </form>
  );
}
