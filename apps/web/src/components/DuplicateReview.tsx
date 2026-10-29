import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { MoneyText } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, useAccounts } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Brief {
  id: string;
  accountId: string;
  postedOn: string;
  payee: string;
  memo: string;
  amountMinor: string;
}
interface Group {
  batchId: string | null;
  filename: string;
  importedOn: string | null;
  strongCount: number;
  items: { id: string; strong: boolean; reason: string; added: Brief; held: Brief }[];
}

/**
 * Rows an import added that may already have been in the books under another key, such as a PDF of a month already
 * imported from CSV. Both copies stay until a person decides: remove the new one, or keep both.
 */
export function DuplicateReview({ canWrite }: { canWrite: boolean }) {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const q = useQuery({
    queryKey: ["import-duplicates"],
    queryFn: () => api<{ groups: Group[]; total: number }>("/api/import/duplicates"),
  });
  const done = async (msg: string) => {
    await qc.invalidateQueries();
    toast.success(msg);
  };
  const one = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "keep" | "remove" }) =>
      api(`/api/import/duplicates/${id}/${action}`, { method: "POST", body: {} }),
    onSuccess: (_r, v) => done(v.action === "remove" ? "The new copy was removed" : "Kept both"),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const batch = useMutation({
    mutationFn: ({
      batchId,
      action,
      onlyStrong,
    }: {
      batchId: string;
      action: "keep" | "remove";
      onlyStrong: boolean;
    }) =>
      api<{ decided: number }>(`/api/import/duplicates/batch/${batchId}/${action}`, {
        method: "POST",
        body: { onlyStrong },
      }),
    onSuccess: (r, v) => done(`${r.decided} ${v.action === "remove" ? "new copies removed" : "pairs kept"}`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const groups = q.data?.groups ?? [];
  if (groups.length === 0) return null;
  const cur = (b: Brief) => accounts.data?.find((a) => a.id === b.accountId)?.currency ?? "INR";
  const label = (b: Brief) => b.payee || b.memo || "(no description)";

  return (
    <section
      aria-label={trl("Rows that may already be in your books")}
      data-section="duplicate-review"
      className="mb-6"
    >
      {groups.map((g) => (
        <Card key={g.batchId ?? "none"} className="mb-4">
          <CardHeader
            title={`${g.items.length} ${g.items.length === 1 ? "row" : "rows"} may already be in your books`}
            description={`From ${g.filename || "an import"}${g.importedOn ? `, ${dateLabel(g.importedOn)}` : ""}. Same amount and a close date as something you already had.`}
            action={
              canWrite && g.batchId ? (
                <div className="flex flex-wrap justify-end gap-2">
                  {g.strongCount > 0 ? (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={batch.isPending}
                      onClick={() =>
                        batch.mutate({ batchId: g.batchId as string, action: "remove", onlyStrong: true })
                      }
                    >
                      Remove the {g.strongCount} sure {g.strongCount === 1 ? "copy" : "copies"}
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      batch.mutate({ batchId: g.batchId as string, action: "keep", onlyStrong: false })
                    }
                  >
                    {trl("Keep all of them")}
                  </Button>
                </div>
              ) : null
            }
          />
          <CardBody>
            <ul className="divide-y divide-border">
              {g.items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1 basis-72">
                    <p className="flex flex-wrap items-center gap-2">
                      <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span className="font-medium">New: {label(i.added)}</span>
                      <span className="text-muted-foreground">{dateLabel(i.added.postedOn)}</span>
                      <MoneyText minor={i.added.amountMinor} currency={cur(i.added)} noSign />
                      {i.strong ? <Badge tone="warning">{trl("Looks the same")}</Badge> : <Badge>{trl("Maybe")}</Badge>}
                    </p>
                    <p className="truncate text-muted-foreground">
                      Already had: {label(i.held)}, {dateLabel(i.held.postedOn)} ({i.reason})
                    </p>
                  </div>
                  {canWrite ? (
                    <span className="flex gap-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => one.mutate({ id: i.id, action: "remove" })}
                      >
                        {trl("Remove the new one")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => one.mutate({ id: i.id, action: "keep" })}
                      >
                        {trl("Keep both")}
                      </Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ))}
    </section>
  );
}
