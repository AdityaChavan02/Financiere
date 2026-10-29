import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Link2, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { dateLabel, fmt } from "@/lib/money";
import { errorMessage, invalidateMoney } from "@/lib/queries";
import type { Transaction } from "@/lib/types";

import { trl } from "@/lib/i18n";
interface TransferItem {
  id: string;
  status: "pending" | "confirmed";
  source: string;
  fromAccount: string;
  toAccount: string;
  fromCurrency: string;
  toCurrency: string;
  inflowMinor: string;
  outflowMinor: string;
  inflowDate: string;
  outflowDate: string;
  kind: string;
}

const KIND_NOTE: Record<string, string> = {
  loan_payment: "Loan payment: counts as spending",
  cc_payment: "Card payment",
  investment_contribution: "Into investments: counts as spending",
};

/** The list of possible transfers the app found, for a person to confirm or dismiss. */
export function TransferReviewDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["transfers", "pending"],
    enabled: open,
    queryFn: () =>
      api<{ transfers: TransferItem[]; pendingCount: number }>("/api/transfers", {
        query: { status: "pending" },
      }),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["transfers"] });
    await invalidateMoney(qc);
  };
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "confirm" | "reject" }) =>
      api(`/api/transfers/${id}/${action}`, { method: "POST", body: {} }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const find = useMutation({
    mutationFn: () => api<{ matched: number }>("/api/transfers/auto-match", { method: "POST", body: {} }),
    onSuccess: async (r) => {
      await refresh();
      toast.success(
        r.matched === 0
          ? "No new transfers found"
          : `Found ${r.matched} possible transfer${r.matched === 1 ? "" : "s"}`,
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const items = list.data?.transfers ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={trl("Possible transfers")}
        description={trl("A payment out of one account and the same amount arriving in another. Confirm the real ones; they stop counting as spending and income.")}
        side="right"
        className="max-w-xl"
      >
        <div className="space-y-4">
          <Button variant="secondary" loading={find.isPending} onClick={() => find.mutate()}>
            <Search aria-hidden="true" /> Look for more
          </Button>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{trl("Nothing is waiting for you.")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {items.map((t) => (
                <li key={t.id} className="space-y-2 p-3">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {t.fromAccount} <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />{" "}
                    {t.toAccount}
                  </p>
                  <p className="tnum text-sm text-muted-foreground">
                    {fmt(BigInt(t.outflowMinor), t.fromCurrency)} out on {dateLabel(t.outflowDate)}
                    {" · "}
                    {fmt(BigInt(t.inflowMinor), t.toCurrency)} in on {dateLabel(t.inflowDate)}
                  </p>
                  {KIND_NOTE[t.kind] ? (
                    <p className="text-xs text-muted-foreground">{KIND_NOTE[t.kind]}</p>
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => act.mutate({ id: t.id, action: "confirm" })}
                    >
                      {trl("Yes, a transfer")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => act.mutate({ id: t.id, action: "reject" })}
                    >
                      {trl("Not a transfer")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** In the transaction editor: link this payment to the matching one in another account. */
export function LinkTransferPanel({ tx, currency }: { tx: Transaction; currency: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const cands = useQuery({
    queryKey: ["transfers", "candidates", tx.id],
    enabled: open,
    queryFn: () =>
      api<{
        candidates: {
          id: string;
          payee: string;
          postedOn: string;
          amountMinor: string;
          accountName: string;
          currency: string;
        }[];
      }>(`/api/transfers/candidates/${tx.id}`),
  });
  const outgoing = BigInt(tx.amountMinor) < 0n;
  const link = useMutation({
    mutationFn: (otherId: string) =>
      api("/api/transfers", {
        method: "POST",
        body: outgoing
          ? { outflowTransactionId: tx.id, inflowTransactionId: otherId }
          : { inflowTransactionId: tx.id, outflowTransactionId: otherId },
      }),
    onSuccess: async () => {
      toast.success("Linked as a transfer");
      await qc.invalidateQueries({ queryKey: ["transfers"] });
      await invalidateMoney(qc);
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (tx.isTransfer) return null;
  return (
    <section aria-labelledby="link-h">
      <div className="flex items-center justify-between gap-3">
        <h3 id="link-h" className="flex items-center gap-2 text-sm font-semibold">
          <Link2 className="size-4" aria-hidden="true" /> Is this a transfer?
        </h3>
        <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Find the other side"}
        </Button>
      </div>
      {open ? (
        <div className="mt-3">
          {(cands.data?.candidates ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{trl("No matching payment found in your other accounts.")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {cands.data?.candidates.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate">{c.payee || "(no description)"}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.accountName} · {dateLabel(c.postedOn)} ·{" "}
                      {fmt(BigInt(c.amountMinor), c.currency || currency)}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={link.isPending}
                    onClick={() => link.mutate(c.id)}
                  >
                    {trl("Link")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
