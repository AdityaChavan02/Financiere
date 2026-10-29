import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogClose } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { errorMessage, invalidateMoney, useMe } from "@/lib/queries";
import type { Account } from "@/lib/types";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
interface Sharing {
  visibility: "household" | "private";
  owner: { userId: string; name: string } | null;
  shares: { userId: string; name: string; permission: "read" | "edit" }[];
  canManage: boolean;
}
interface Member {
  id: string;
  name: string;
  disabled: boolean;
  role: string;
}

type Perm = "none" | "read" | "edit";

/** Who can see this account: everyone in the household, or only the owner and the people picked. */
export function AccountSharingBody({ account, onDone }: { account: Account; onDone: () => void }) {
  const qc = useQueryClient();
  const me = useMe();
  const sharing = useQuery({
    queryKey: ["sharing", account.id],
    queryFn: () => api<Sharing>(`/api/accounts/${account.id}/sharing`),
  });
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () => api<{ members: Member[] }>("/api/members"),
  });
  const [visibility, setVisibility] = useState<"household" | "private">("household");
  const [perm, setPerm] = useState<Record<string, Perm>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sharing.data) return;
    setVisibility(sharing.data.visibility);
    setPerm(Object.fromEntries(sharing.data.shares.map((s) => [s.userId, s.permission])));
  }, [sharing.data]);

  const meId = me.data?.user.id;
  const ownerId = sharing.data?.owner?.userId ?? null;
  const claimable = ownerId === null && (me.data?.user.role === "owner" || me.data?.user.role === "admin");
  const canManage = sharing.data?.canManage || claimable;
  const others = (members.data?.members ?? []).filter((m) => !m.disabled && m.id !== (ownerId ?? meId));

  async function save() {
    setBusy(true);
    try {
      await api(`/api/accounts/${account.id}/sharing`, {
        method: "PUT",
        body: {
          visibility,
          shares: Object.entries(perm)
            .filter(([, p]) => p !== "none")
            .map(([userId, permission]) => ({ userId, permission })),
        },
      });
      await invalidateMoney(qc);
      await qc.invalidateQueries({ queryKey: ["sharing", account.id] });
      toast.success(
        visibility === "private"
          ? "Only the people you chose can see this account"
          : "Everyone in the household can see this account",
      );
      onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const choice = (value: "household" | "private", title: string, text: string, Icon: typeof Lock) => (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm",
        visibility === value ? "border-primary bg-primary-soft" : "border-border hover:bg-accent",
        !canManage && "cursor-default opacity-70",
      )}
    >
      <input
        type="radio"
        name="visibility"
        className="mt-1 accent-[var(--primary)]"
        checked={visibility === value}
        disabled={!canManage}
        onChange={() => setVisibility(value)}
      />
      <span>
        <span className="flex items-center gap-2 font-medium">
          <Icon className="size-4" aria-hidden="true" /> {title}
        </span>
        <span className="mt-0.5 block text-muted-foreground">{text}</span>
      </span>
    </label>
  );

  return (
    <div className="space-y-5">
      {sharing.data?.owner ? (
        <p className="text-sm text-muted-foreground">
          Owner: <span className="font-medium text-foreground">{sharing.data.owner.name}</span>
        </p>
      ) : null}
      <fieldset className="space-y-2" disabled={!canManage}>
        <legend className="sr-only">{trl("Who can see this account")}</legend>
        {choice(
          "household",
          "Everyone in the household",
          "Everyone sees it, with its transactions, in reports and budgets.",
          Users,
        )}
        {choice(
          "private",
          "Only me and people I choose",
          "Hidden from everyone else, including the household admin.",
          Lock,
        )}
      </fieldset>

      {visibility === "private" ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">{trl("Share with")}</h3>
          {others.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {trl("Invite people to the household first, from Settings.")}
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {others.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate">{m.name}</span>
                  <div className="w-44">
                    <Select
                      aria-label={`Access for ${m.name}`}
                      value={perm[m.id] ?? "none"}
                      disabled={!canManage || m.role === "viewer"}
                      onValueChange={(v) => setPerm((p) => ({ ...p, [m.id]: v as Perm }))}
                      options={[
                        { value: "none", label: "No access" },
                        { value: "read", label: "Can see" },
                        ...(m.role === "viewer" ? [] : [{ value: "edit", label: "Can add and change" }]),
                      ]}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {!canManage && sharing.data ? (
        <p className="text-sm text-muted-foreground">{trl("Only the account's owner can change who sees it.")}</p>
      ) : null}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Close")}</Button>
        </DialogClose>
        {canManage ? (
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {trl("Save")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
