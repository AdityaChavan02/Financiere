import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Member {
  id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "member" | "viewer";
  disabled: boolean;
  createdAt: string;
  twoStep: boolean;
  lastSeenAt: string | null;
}
interface Invitation {
  id: string;
  email: string;
  role: string;
  createdAt: string;
  expiresAt: string;
}
interface Listing {
  members: Member[];
  invitations: Invitation[];
  canManage: boolean;
}

const ROLE_HELP: Record<string, string> = {
  admin: "Can do everything except change the owner. Can invite and manage people.",
  member: "Can add and change data.",
  viewer: "Can look but not change anything.",
};

function LinkBox({ title, note, url }: { title: string; note: string; url: string }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{note}</p>
      <p className="text-sm font-medium">{title}</p>
      <div className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2">
        <code className="min-w-0 flex-1 break-all text-xs">{url}</code>
        <Button
          size="sm"
          variant="ghost"
          aria-label={trl("Copy link")}
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => toast.success("Copied"));
          }}
        >
          <Copy aria-hidden="true" />
        </Button>
      </div>
      <div className="flex justify-end">
        <DialogClose asChild>
          <Button variant="primary">{trl("Done")}</Button>
        </DialogClose>
      </div>
    </div>
  );
}

export function MembersCard() {
  const qc = useQueryClient();
  const me = useMe();
  const list = useQuery({ queryKey: ["members"], queryFn: () => api<Listing>("/api/members") });
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "member" | "viewer">("member");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ title: string; note: string; url: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["members"] });

  const change = useMutation({
    mutationFn: (v: { id: string; role?: string; disabled?: boolean }) =>
      api(`/api/members/${v.id}`, { method: "PATCH", body: { role: v.role, disabled: v.disabled } }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/members/invitations/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });

  const myRole = me.data?.user.role;
  const meId = me.data?.user.id;
  const canManage = list.data?.canManage ?? false;

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter their email address.");
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<{ path: string; note: string }>("/api/members/invitations", {
        method: "POST",
        body: { email, role },
      });
      setInviting(false);
      setEmail("");
      setLink({
        title: `Invitation for ${email}`,
        note: r.note,
        url: `${window.location.origin}${r.path}`,
      });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetLink(m: Member) {
    try {
      const r = await api<{ path: string; note: string }>(`/api/members/${m.id}/reset-link`, {
        method: "POST",
      });
      setLink({
        title: `Password reset for ${m.name}`,
        note: r.note,
        url: `${window.location.origin}${r.path}`,
      });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const roleOptions = [
    ...(myRole === "owner" ? [{ value: "admin", label: "Admin" }] : []),
    { value: "member", label: "Member" },
    { value: "viewer", label: "Viewer" },
  ];

  return (
    <>
      <Card className="lg:col-span-2">
        <CardHeader
          title={trl("People in this household")}
          description={trl("Everyone who can sign in. Private accounts stay private, whatever the role.")}
          action={
            canManage ? (
              <Button size="sm" variant="primary" onClick={() => setInviting(true)}>
                <UserPlus aria-hidden="true" /> Invite
              </Button>
            ) : undefined
          }
        />
        <CardBody>
          <ul className="divide-y divide-border">
            {(list.data?.members ?? []).map((m) => {
              const editable =
                canManage &&
                m.id !== meId &&
                m.role !== "owner" &&
                !(myRole === "admin" && m.role === "admin");
              return (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {m.name} {m.id === meId ? <Badge tone="primary">{trl("You")}</Badge> : null}{" "}
                      {m.disabled ? <Badge tone="danger">{trl("Disabled")}</Badge> : null}{" "}
                      {m.twoStep ? <Badge tone="success">{trl("Two-step")}</Badge> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {m.email}
                      {m.lastSeenAt
                        ? ` · active ${dateLabel(m.lastSeenAt.slice(0, 10))}`
                        : " · not signed in yet"}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {editable ? (
                      <>
                        <div className="w-32">
                          <Select
                            aria-label={`Role of ${m.name}`}
                            value={m.role}
                            onValueChange={(v) => change.mutate({ id: m.id, role: v })}
                            options={roleOptions}
                          />
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => void resetLink(m)}>
                          {trl("Reset password")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => change.mutate({ id: m.id, disabled: !m.disabled })}
                        >
                          {m.disabled ? "Enable" : "Disable"}
                        </Button>
                      </>
                    ) : (
                      <Badge className="capitalize">{m.role}</Badge>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>

          {canManage && (list.data?.invitations.length ?? 0) > 0 ? (
            <div className="mt-4">
              <h3 className="text-sm font-medium">{trl("Waiting to join")}</h3>
              <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                {list.data?.invitations.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate">
                      {i.email} <span className="text-muted-foreground">as {i.role}</span>
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        · expires {dateLabel(i.expiresAt.slice(0, 10))}
                      </span>
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>
                      {trl("Cancel")}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Dialog open={inviting} onOpenChange={setInviting}>
        <DialogContent title={trl("Invite someone")} description={trl("They get a link to choose their own password.")}>
          <form onSubmit={invite} noValidate className="space-y-4">
            <Field label={trl("Email address")} required error={error}>
              {(p) => (
                <Input
                  {...p}
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoFocus
                />
              )}
            </Field>
            <Field label={trl("What they can do")} help={ROLE_HELP[role]}>
              {(p) => (
                <Select
                  {...p}
                  value={role}
                  onValueChange={(v) => setRole(v as typeof role)}
                  options={roleOptions}
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Cancel")}</Button>
              </DialogClose>
              <Button type="submit" variant="primary" loading={busy}>
                {trl("Create invitation")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={link !== null} onOpenChange={(o) => !o && setLink(null)}>
        <DialogContent title={link?.title ?? "Link"}>
          {link ? <LinkBox title={trl("Link")} note={link.note} url={link.url} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
