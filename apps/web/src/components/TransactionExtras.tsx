import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Paperclip, Plus, Split, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { CategorySelect } from "@/components/CategorySelect";
import { MoneyInput } from "@/components/money";
import { Button } from "@/components/ui/button";
import { api, download, upload } from "@/lib/api";
import { fmt } from "@/lib/money";
import { errorMessage, invalidateMoney, useCategories } from "@/lib/queries";
import type { Attachment, SplitPart, Transaction } from "@/lib/types";

import { trl } from "@/lib/i18n";
/**
 * The two "more to this payment" panels shown when editing a transaction: how it is divided across
 * categories, and the receipts attached to it. Both talk to their own endpoints, so they work
 * independently of the main form's Save button.
 */
export function TransactionExtras({ tx, currency }: { tx: Transaction; currency: string }) {
  return (
    <div className="mt-6 space-y-6 border-t border-border pt-5">
      {tx.isTransfer ? null : <SplitPanel tx={tx} currency={currency} />}
      <AttachmentPanel txId={tx.id} />
    </div>
  );
}

// ------------------------------------------------------------------ splits
interface Draft {
  amount: bigint | null;
  categoryId: string;
}

function SplitPanel({ tx, currency }: { tx: Transaction; currency: string }) {
  const qc = useQueryClient();
  const categories = useCategories();
  const whole = BigInt(tx.amountMinor);
  const sign = whole < 0n ? -1n : 1n;
  const abs = whole < 0n ? -whole : whole;

  const existing = useQuery({
    queryKey: ["splits", tx.id],
    enabled: tx.isSplit,
    queryFn: async () => (await api<{ splits: SplitPart[] }>(`/api/transactions/${tx.id}/splits`)).splits,
  });
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<Draft[]>([]);
  const [error, setError] = useState<string | undefined>();

  const start = () => {
    const fromServer = (existing.data ?? []).map((s) => ({
      amount: BigInt(s.amountMinor) * sign,
      categoryId: s.categoryId ?? "",
    }));
    setRows(
      fromServer.length >= 2
        ? fromServer
        : [
            { amount: abs, categoryId: tx.categoryId ?? "" },
            { amount: null, categoryId: "" },
          ],
    );
    setEditing(true);
    setError(undefined);
  };

  const done = async () => {
    await invalidateMoney(qc);
    await qc.invalidateQueries({ queryKey: ["splits", tx.id] });
  };
  const save = useMutation({
    mutationFn: (parts: { amountMinor: string; categoryId: string | null }[]) =>
      api(`/api/transactions/${tx.id}/splits`, { method: "PUT", body: { parts } }),
    onSuccess: async () => {
      await done();
      setEditing(false);
      toast.success("Split saved");
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/transactions/${tx.id}/splits`, { method: "DELETE" }),
    onSuccess: async () => {
      await done();
      setEditing(false);
      toast.success("Split removed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const sum = rows.reduce((s, r) => s + (r.amount ?? 0n), 0n);
  const left = abs - sum;
  const options = (categories.data ?? [])
    .filter((c) => c.kind !== "transfer")
    .map((c) => ({ value: c.id, label: c.name }));

  if (!editing) {
    return (
      <section aria-labelledby="split-h">
        <div className="flex items-center justify-between gap-3">
          <h3 id="split-h" className="flex items-center gap-2 text-sm font-semibold">
            <Split className="size-4" aria-hidden="true" /> Split across categories
          </h3>
          <Button size="sm" variant="secondary" onClick={start}>
            {tx.isSplit ? "Edit split" : "Split this payment"}
          </Button>
        </div>
        {tx.isSplit ? (
          <ul className="mt-3 divide-y divide-border rounded-lg border border-border text-sm">
            {(existing.data ?? []).map((s) => (
              <li key={s.id} className="flex justify-between gap-3 px-3 py-2">
                <span>{options.find((o) => o.value === s.categoryId)?.label ?? "Uncategorised"}</span>
                <span className="tnum">{fmt(BigInt(s.amountMinor) * sign, currency)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            {trl("One receipt, several categories. The account balance does not change.")}
          </p>
        )}
      </section>
    );
  }

  return (
    <section aria-labelledby="split-h">
      <h3 id="split-h" className="flex items-center gap-2 text-sm font-semibold">
        <Split className="size-4" aria-hidden="true" /> Split {fmt(abs, currency)}
      </h3>
      <div className="mt-3 space-y-2">
        {rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional drafts
          <div key={i} className="grid gap-2 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <CategorySelect
                aria-label={`Part ${i + 1} category`}
                value={r.categoryId}
                onValueChange={(v) =>
                  setRows((rs) => rs.map((x, k) => (k === i ? { ...x, categoryId: v } : x)))
                }
                allowEmpty
                emptyLabel={trl("Uncategorised")}
                placeholder={trl("Category")}
              />
            </div>
            <div className="sm:col-span-4">
              <MoneyInput
                aria-label={`Part ${i + 1} amount`}
                valueMinor={r.amount}
                currency={currency}
                onChange={(v) => setRows((rs) => rs.map((x, k) => (k === i ? { ...x, amount: v } : x)))}
              />
            </div>
            <div className="flex justify-end sm:col-span-2">
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove part ${i + 1}`}
                disabled={rows.length <= 2}
                onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm" aria-live="polite">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setRows((rs) => [...rs, { amount: left > 0n ? left : null, categoryId: "" }])}
        >
          <Plus aria-hidden="true" /> Add a part
        </Button>
        <span className={left === 0n ? "text-success" : "text-warning"}>
          {left === 0n
            ? "Adds up exactly"
            : `${fmt(left < 0n ? -left : left, currency)} ${left > 0n ? "left to assign" : "too much"}`}
        </span>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {tx.isSplit ? (
          <Button
            variant="ghost"
            className="text-danger"
            loading={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {trl("Remove split")}
          </Button>
        ) : null}
        <Button variant="secondary" onClick={() => setEditing(false)}>
          {trl("Cancel")}
        </Button>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={left !== 0n}
          onClick={() => {
            if (rows.some((r) => !r.amount || r.amount <= 0n))
              return setError("Every part needs an amount above zero");
            save.mutate(
              rows.map((r) => ({
                amountMinor: ((r.amount as bigint) * sign).toString(),
                categoryId: r.categoryId || null,
              })),
            );
          }}
        >
          {trl("Save split")}
        </Button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ attachments
function AttachmentPanel({ txId }: { txId: string }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const list = useQuery({
    queryKey: ["attachments", txId],
    queryFn: async () =>
      (await api<{ attachments: Attachment[] }>(`/api/transactions/${txId}/attachments`)).attachments,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["attachments", txId] });
  const add = useMutation({
    mutationFn: (file: File) => upload(`/api/transactions/${txId}/attachments`, file),
    onSuccess: async () => {
      await refresh();
      toast.success("Receipt attached");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/transactions/${txId}/attachments/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const items = list.data ?? [];

  return (
    <section aria-labelledby="att-h">
      <div className="flex items-center justify-between gap-3">
        <h3 id="att-h" className="flex items-center gap-2 text-sm font-semibold">
          <Paperclip className="size-4" aria-hidden="true" /> Receipts
        </h3>
        <Button size="sm" variant="secondary" loading={add.isPending} onClick={() => input.current?.click()}>
          {trl("Attach a file")}
        </Button>
        <input
          ref={input}
          type="file"
          className="sr-only"
          aria-label={trl("Choose a receipt file")}
          accept="image/jpeg,image/png,image/gif,image/webp,application/pdf"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) add.mutate(f);
            e.target.value = "";
          }}
        />
      </div>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">{trl("PDF or image, up to 10 MB. Stored encrypted.")}</p>
      ) : (
        <ul className="mt-3 divide-y divide-border rounded-lg border border-border text-sm">
          {items.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="min-w-0 truncate">{a.filename}</span>
              <span className="flex shrink-0 gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Download ${a.filename}`}
                  onClick={() =>
                    void download(`/api/transactions/${txId}/attachments/${a.id}`, a.filename).catch((e) =>
                      toast.error(errorMessage(e)),
                    )
                  }
                >
                  <Download />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove ${a.filename}`}
                  onClick={() => remove.mutate(a.id)}
                >
                  <Trash2 />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
