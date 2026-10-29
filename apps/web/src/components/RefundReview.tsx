import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Undo2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MoneyText } from "@/components/money";
import { Button } from "@/components/ui/button";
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
interface Link {
  id: string;
  reason: string;
  amountMinor: string;
  refund: Brief;
  original: Brief;
}

/**
 * Credits the app thinks undo an earlier purchase. Nothing changes until a person confirms; then the refund counts
 * against that purchase (its month and category) instead of looking like income.
 */
export function RefundReview({ canWrite }: { canWrite: boolean }) {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ["refunds"], queryFn: () => api<{ suggested: Link[] }>("/api/refunds") });
  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "confirm" | "reject" }) =>
      api(`/api/refunds/${id}/${action}`, { method: "POST", body: {} }),
    onSuccess: async (_r, v) => {
      await qc.invalidateQueries();
      toast.success(
        v.action === "confirm"
          ? "Matched: the refund now counts against that purchase"
          : "Left as money received",
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const list = q.data?.suggested ?? [];
  if (list.length === 0) return null;
  const shown = all ? list : list.slice(0, 3);
  const currency = (b: Brief) => accounts.data?.find((a) => a.id === b.accountId)?.currency ?? "INR";
  const name = (b: Brief) => b.payee || b.memo || "(no description)";

  return (
    <section
      aria-label={trl("Possible refunds")}
      data-section="refund-review"
      className="mb-4 rounded-lg border border-border bg-primary-soft p-4 text-sm"
    >
      <h2 className="flex items-center gap-2 font-semibold">
        <Undo2 className="size-4" aria-hidden="true" />
        {list.length} {list.length === 1 ? "credit looks" : "credits look"} like a refund
      </h2>
      <p className="mt-0.5 text-muted-foreground">
        {trl("Say yes and each refund is counted against the purchase it undoes, in that month, instead of as income.")}
      </p>
      <ul className="mt-3 divide-y divide-border rounded-md bg-card">
        {shown.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1 basis-64">
              <p className="truncate">
                <span className="font-medium">{name(l.refund)}</span>{" "}
                <span className="text-muted-foreground">{dateLabel(l.refund.postedOn)}</span>{" "}
                <MoneyText minor={l.refund.amountMinor} currency={currency(l.refund)} noSign />
              </p>
              <p className="truncate text-muted-foreground">
                undoes {name(l.original)}, {dateLabel(l.original.postedOn)},{" "}
                <MoneyText
                  minor={l.original.amountMinor}
                  currency={currency(l.original)}
                  noSign
                  tone="plain"
                />{" "}
                <span className="text-xs">({l.reason})</span>
              </p>
            </div>
            {canWrite ? (
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="primary"
                  loading={
                    decide.isPending && decide.variables?.id === l.id && decide.variables.action === "confirm"
                  }
                  onClick={() => decide.mutate({ id: l.id, action: "confirm" })}
                >
                  <Check aria-hidden="true" /> Yes, match
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => decide.mutate({ id: l.id, action: "reject" })}
                  aria-label={`Not a refund: ${name(l.refund)}`}
                >
                  <X aria-hidden="true" /> No
                </Button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {list.length > 3 ? (
        <Button className="mt-2" size="sm" variant="ghost" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </Button>
      ) : null}
    </section>
  );
}
