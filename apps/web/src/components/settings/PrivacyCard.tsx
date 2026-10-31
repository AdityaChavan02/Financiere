import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Privacy {
  noticeVersion: string;
  consents: { kind: string; version: string; granted: boolean; at: string }[];
  assistant: { modelAvailable: boolean; modelEnabled: boolean; sends: string[]; goesTo: string | null };
  household: { name: string };
}

interface Receipt {
  id: string;
  erasedAt: string;
  filesRemoved: number;
  rowsRemoved: Record<string, number>;
}

/** What the person agreed to, what the assistant may see, and the way out: take everything, or erase it. */
export function PrivacyCard() {
  const me = useMe();
  const qc = useQueryClient();
  const isOwner = me.data?.user.role === "owner";
  const canChoose = isOwner || me.data?.user.role === "admin";
  const q = useQuery({ queryKey: ["privacy"], queryFn: () => api<Privacy>("/api/privacy") });
  const [erasing, setErasing] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const consent = useMutation({
    mutationFn: (granted: boolean) =>
      api("/api/privacy/consent", { method: "POST", body: { kind: "assistant_model", granted } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["privacy"] });
      await qc.invalidateQueries({ queryKey: ["agent-status"] });
      await qc.invalidateQueries({ queryKey: ["embeddings-status"] });
      toast.success("Saved");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const erase = useMutation({
    mutationFn: () =>
      api<{ receipt: Receipt }>("/api/privacy/household", { method: "DELETE", body: { password, confirm } }),
    onSuccess: (r) => {
      setReceipt(r.receipt);
      qc.clear();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (receipt) {
    return (
      <Card id="privacy" className="scroll-mt-20 lg:col-span-2" data-section="erased">
        <CardHeader title={trl("Your household has been erased")} />
        <CardBody className="space-y-2 text-sm">
          <p>
            Every record, file and sign-in was removed (
            {Object.values(receipt.rowsRemoved).reduce((s, n) => s + n, 0)} records and {receipt.filesRemoved}{" "}
            files). Nothing about it remains except a receipt without names or amounts.
          </p>
          <p className="text-muted-foreground">
            Receipt {receipt.id}, {new Date(receipt.erasedAt).toLocaleString()}. Backups you took yourself
            still hold the data until you delete them. On the desktop app, its own safety copies were removed.
          </p>
          <Button asChild variant="secondary">
            <a href="/login">{trl("Back to sign in")}</a>
          </Button>
        </CardBody>
      </Card>
    );
  }

  if (q.isPending || !q.data) return <Skeleton className="h-40 lg:col-span-2" />;
  const p = q.data;
  const accepted = p.consents.filter((c) => c.granted && (c.kind === "terms" || c.kind === "privacy"));

  return (
    <Card id="privacy" className="scroll-mt-20 lg:col-span-2" data-section="privacy">
      <CardHeader
        title={trl("Privacy and your data")}
        description={trl("What you have agreed to, what the assistant may look at, and how to take your data or remove it.")}
      />
      <CardBody className="space-y-6">
        <section aria-label={trl("Agreed notices")}>
          <h3 className="text-sm font-semibold">{trl("Terms and privacy notice")}</h3>
          <p className="text-sm text-muted-foreground">
            {accepted.length > 0
              ? `Accepted: ${accepted.map((c) => c.kind).join(" and ")}, version ${accepted[0]?.version}.`
              : "Nothing recorded for this sign-in."}{" "}
            Current version {p.noticeVersion}.
          </p>
        </section>

        <section aria-label={trl("Assistant and language model")}>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-success" aria-hidden="true" /> Assistant and language model
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            By default the assistant answers from built-in rules, and nothing leaves this server.
            {p.assistant.modelAvailable
              ? " This install can also use a language model. If you allow it, this is what is sent:"
              : " No language model is set up on this install, so there is nothing to allow."}
          </p>
          {p.assistant.modelAvailable ? (
            <>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {p.assistant.sends.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              {p.assistant.goesTo ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  It goes to <span className="font-medium text-foreground">{p.assistant.goesTo}</span>.
                </p>
              ) : null}
              <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={p.assistant.modelEnabled}
                  disabled={!canChoose || consent.isPending}
                  onChange={(e) => consent.mutate(e.target.checked)}
                />
                <span>{trl("Let the assistant use the language model for this household")}</span>
              </label>
              {!canChoose ? (
                <p className="text-xs text-muted-foreground">{trl("Only the owner or an admin can change this.")}</p>
              ) : null}
            </>
          ) : null}
        </section>

        <section aria-label={trl("Take your data")}>
          <h3 className="text-sm font-semibold">{trl("Take your data with you")}</h3>
          <p className="text-sm text-muted-foreground">
            {trl("A full sealed backup, or transactions as a spreadsheet, are always free and never depend on anything else.")}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link to="/settings#export">
                <Download aria-hidden="true" /> {trl("Export and backup")}
              </Link>
            </Button>
          </div>
        </section>

        {isOwner ? (
          <section aria-label={trl("Erase the household")} className="rounded-lg border border-danger/40 p-4">
            <h3 className="text-sm font-semibold text-danger-ink">{trl("Erase this household")}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Removes every record, document and sign-in in {p.household.name}, for everyone in it. This
              cannot be undone. On the desktop app, its automatic safety copies in the data folder are removed
              too. Take a backup first if you may want it back.
            </p>
            {!erasing ? (
              <Button className="mt-3" variant="secondary" onClick={() => setErasing(true)}>
                <Trash2 aria-hidden="true" /> Erase this household…
              </Button>
            ) : (
              <form
                className="mt-3 grid gap-3 sm:max-w-md"
                onSubmit={(e) => {
                  e.preventDefault();
                  erase.mutate();
                }}
              >
                <Field label={trl("Your password")} required>
                  {(f) => (
                    <Input
                      {...f}
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  )}
                </Field>
                <Field label={`Type: delete ${p.household.name}`} required>
                  {(f) => <Input {...f} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
                </Field>
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    variant="danger"
                    loading={erase.isPending}
                    disabled={
                      !password || confirm.trim().toLowerCase() !== `delete ${p.household.name}`.toLowerCase()
                    }
                  >
                    {trl("Erase everything")}
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setErasing(false)}>
                    {trl("Cancel")}
                  </Button>
                </div>
              </form>
            )}
          </section>
        ) : null}
      </CardBody>
    </Card>
  );
}
