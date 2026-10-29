import { startRegistration } from "@simplewebauthn/browser";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Fingerprint, KeyRound, Laptop, ShieldCheck, Smartphone } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Overview {
  email: string;
  passwordSet: boolean;
  totpEnabled: boolean;
  recoveryCodesLeft: number;
  passkeys: { id: string; name: string; created_at: string; last_used_at: string | null }[];
  ssoIdentities: { id: string; issuer: string; email: string }[];
  activeApiKeys: number;
}
interface SessionRow {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string;
  ip: string;
  current: boolean;
}
interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  scope: "read" | "write";
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

const SEC = ["security"] as const;

function useOverview() {
  return useQuery({ queryKey: [...SEC, "overview"], queryFn: () => api<Overview>("/api/security/overview") });
}

function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad/.test(ua)
        ? "iOS"
        : /Mac OS/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}

function CopyBox({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2">
      <code className="min-w-0 flex-1 break-all text-xs" data-testid={`copy-${label.split(" ").join("-")}`}>
        {value}
      </code>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Copy ${label}`}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => toast.success("Copied"));
        }}
      >
        <Copy aria-hidden="true" />
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ password
function PasswordForm({ hasPassword, onDone }: { hasPassword: boolean; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (next.length < 12) return setError("Use at least 12 characters.");
        setBusy(true);
        setError(undefined);
        try {
          await api("/api/security/password", {
            method: "POST",
            body: { currentPassword: current, newPassword: next },
          });
          toast.success("Password changed. Other devices were signed out.");
          onDone();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      {hasPassword ? (
        <Field label={trl("Current password")} required>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      <Field label={trl("New password")} required help="At least 12 characters." error={error}>
        {(p) => (
          <Input
            {...p}
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={busy}>
          {trl("Change password")}
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ two-step sign-in
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {trl("Keep these somewhere safe, such as a password manager or a printed page. Each one works once, if you lose your phone. They are not shown again.")}
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted p-3 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex justify-between gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(codes.join("\n")).then(() => toast.success("Copied"));
          }}
        >
          <Copy aria-hidden="true" /> Copy
        </Button>
        <Button variant="primary" onClick={onDone}>
          {trl("I have saved them")}
        </Button>
      </div>
    </div>
  );
}

function TotpSetup({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<"scan" | "codes">("scan");
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await api<{ secret: string; uri: string }>("/api/security/totp/begin", { method: "POST" });
        if (!live) return;
        setSecret(r.secret);
        setQr(await QRCode.toDataURL(r.uri, { margin: 1, width: 192 }));
      } catch (err) {
        if (live) setError(errorMessage(err));
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  if (step === "codes") return <RecoveryCodes codes={codes} onDone={onDone} />;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          const r = await api<{ recoveryCodes: string[] }>("/api/security/totp/enable", {
            method: "POST",
            body: { code },
          });
          setCodes(r.recoveryCodes);
          setStep("codes");
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          {trl("Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy, 1Password, ...).")}
        </li>
        <li>{trl("Scan this picture, or type the key below.")}</li>
        <li>{trl("Enter the 6 digits it shows.")}</li>
      </ol>
      <div className="flex flex-col items-center gap-3">
        {qr ? (
          <img
            src={qr}
            alt={trl("QR code for your authenticator app")}
            width={192}
            height={192}
            className="rounded-lg bg-white p-2"
          />
        ) : (
          <div className="size-48 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
        )}
        {secret ? <CopyBox value={secret} label={trl("setup key")} /> : null}
      </div>
      <Field label={trl("6-digit code")} required error={error}>
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={busy} disabled={code.length !== 6}>
          {trl("Turn on")}
        </Button>
      </div>
    </form>
  );
}

function TotpOff({ hasPassword, onDone }: { hasPassword: boolean; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          await api("/api/security/totp/disable", { method: "POST", body: { password, code } });
          toast.success("Two-step sign-in is off");
          onDone();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      {hasPassword ? (
        <Field label={trl("Password")} required>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      <Field label={trl("Code from your app, or a recovery code")} required error={error}>
        {(p) => (
          <Input {...p} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="danger" loading={busy}>
          {trl("Turn off")}
        </Button>
      </div>
    </form>
  );
}

function NewRecoveryCodes({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          const r = await api<{ recoveryCodes: string[] }>("/api/security/recovery-codes", {
            method: "POST",
            body: { code },
          });
          setCodes(r.recoveryCodes);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-sm text-muted-foreground">{trl("This replaces your old recovery codes with 8 new ones.")}</p>
      <Field label={trl("Code from your authenticator app")} required error={error}>
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy} disabled={code.length !== 6}>
          {trl("Get new codes")}
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ API keys
function NewKey({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"read" | "write">("read");
  const [days, setDays] = useState("90");
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  if (created) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Copy this key now. It is not shown again. Use it as <code>Authorization: Bearer ...</code>.
        </p>
        <CopyBox value={created} label={trl("API key")} />
        <div className="flex justify-end">
          <Button variant="primary" onClick={onDone}>
            {trl("Done")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Give the key a name so you can recognise it later.");
        setBusy(true);
        setError(undefined);
        try {
          const r = await api<{ key: string }>("/api/security/api-keys", {
            method: "POST",
            body: { name: name.trim(), scope, expiresInDays: days === "never" ? null : Number(days) },
          });
          setCreated(r.key);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label={trl("Name")} required error={error} help="For example: spreadsheet, home dashboard.">
        {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />}
      </Field>
      <Field label={trl("What it may do")}>
        {(p) => (
          <Select
            {...p}
            value={scope}
            onValueChange={(v) => setScope(v as "read" | "write")}
            options={[
              { value: "read", label: "Read only" },
              { value: "write", label: "Read and change" },
            ]}
          />
        )}
      </Field>
      <Field label={trl("Expires")}>
        {(p) => (
          <Select
            {...p}
            value={days}
            onValueChange={setDays}
            options={[
              { value: "30", label: "In 30 days" },
              { value: "90", label: "In 90 days" },
              { value: "365", label: "In a year" },
              { value: "never", label: "Never" },
            ]}
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={busy}>
          {trl("Create key")}
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ the card
type Dlg = "password" | "totp-on" | "totp-off" | "codes" | "key" | null;

export function SecurityCards() {
  const qc = useQueryClient();
  const overview = useOverview();
  const sessions = useQuery({
    queryKey: [...SEC, "sessions"],
    queryFn: () => api<{ sessions: SessionRow[] }>("/api/security/sessions"),
  });
  const keys = useQuery({
    queryKey: [...SEC, "keys"],
    queryFn: () => api<{ keys: KeyRow[] }>("/api/security/api-keys"),
  });
  const [dlg, setDlg] = useState<Dlg>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: SEC });
  const close = () => {
    setDlg(null);
    void refresh();
  };
  const o = overview.data;

  const revokeSession = useMutation({
    mutationFn: (id: string) => api(`/api/security/sessions/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revokeOthers = useMutation({
    mutationFn: () => api<{ revoked: number }>("/api/security/sessions/revoke-others", { method: "POST" }),
    onSuccess: (r) => {
      toast.success(
        r.revoked
          ? `Signed out of ${r.revoked} other device${r.revoked === 1 ? "" : "s"}`
          : "No other devices",
      );
      void refresh();
    },
  });
  const revokeKey = useMutation({
    mutationFn: (id: string) => api(`/api/security/api-keys/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removePasskey = useMutation({
    mutationFn: (id: string) => api(`/api/security/passkeys/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });

  async function addPasskey() {
    setPasskeyBusy(true);
    try {
      const options = await api<Parameters<typeof startRegistration>[0]["optionsJSON"]>(
        "/api/security/passkeys/options",
        { method: "POST", body: {} },
      );
      const response = await startRegistration({ optionsJSON: options });
      const name = deviceLabel(navigator.userAgent);
      await api("/api/security/passkeys", { method: "POST", body: { response, name } });
      toast.success("Passkey added");
      await refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (!/cancel|abort|NotAllowed/i.test(msg)) toast.error(errorMessage(err));
    } finally {
      setPasskeyBusy(false);
    }
  }

  const passkeySupported = typeof window !== "undefined" && "PublicKeyCredential" in window;

  return (
    <>
      <Card>
        <CardHeader title={trl("Sign-in")} description={trl("How you prove it is you.")} />
        <CardBody className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">{trl("Password")}</p>
              <p className="text-xs text-muted-foreground">
                {o?.passwordSet ? "Set" : "Not set. You sign in with a passkey or single sign-on."}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setDlg("password")}>
              {o?.passwordSet ? "Change" : "Set a password"}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="flex items-center gap-2 text-sm font-medium">
                Two-step sign-in
                {o?.totpEnabled ? (
                  <Badge tone="success">
                    <ShieldCheck className="size-3" aria-hidden="true" /> On
                  </Badge>
                ) : (
                  <Badge>{trl("Off")}</Badge>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {o?.totpEnabled
                  ? `A code from your phone is asked after the password. ${o.recoveryCodesLeft} recovery code${o.recoveryCodesLeft === 1 ? "" : "s"} left.`
                  : "Ask for a code from your phone after the password."}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {o?.totpEnabled ? (
                <>
                  <Button variant="ghost" size="sm" onClick={() => setDlg("codes")}>
                    {trl("New codes")}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setDlg("totp-off")}>
                    {trl("Turn off")}
                  </Button>
                </>
              ) : (
                <Button variant="primary" size="sm" onClick={() => setDlg("totp-on")}>
                  {trl("Turn on")}
                </Button>
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{trl("Passkeys")}</p>
                <p className="text-xs text-muted-foreground">
                  {trl("Sign in with your fingerprint, face or device PIN. Nothing to type.")}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={passkeyBusy}
                disabled={!passkeySupported}
                onClick={() => void addPasskey()}
              >
                <Fingerprint aria-hidden="true" /> Add
              </Button>
            </div>
            {!passkeySupported ? (
              <p className="mt-2 text-xs text-muted-foreground">{trl("This browser does not support passkeys.")}</p>
            ) : null}
            {o && o.passkeys.length > 0 ? (
              <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
                {o.passkeys.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="text-xs text-muted-foreground">
                        Added {dateLabel(p.created_at.slice(0, 10))}
                        {p.last_used_at ? ` · used ${dateLabel(p.last_used_at.slice(0, 10))}` : ""}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove passkey ${p.name}`}
                      onClick={() => removePasskey.mutate(p.id)}
                    >
                      {trl("Remove")}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          {o && o.ssoIdentities.length > 0 ? (
            <div>
              <p className="text-sm font-medium">{trl("Single sign-on")}</p>
              <p className="text-xs text-muted-foreground">
                Linked: {o.ssoIdentities.map((s) => s.email || s.issuer).join(", ")}
              </p>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={trl("Signed-in devices")}
          description={trl("Where you are signed in right now.")}
          action={
            (sessions.data?.sessions.length ?? 0) > 1 ? (
              <Button
                size="sm"
                variant="secondary"
                loading={revokeOthers.isPending}
                onClick={() => revokeOthers.mutate()}
              >
                {trl("Sign out the others")}
              </Button>
            ) : undefined
          }
        />
        <CardBody>
          <ul className="divide-y divide-border">
            {(sessions.data?.sessions ?? []).map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="flex min-w-0 items-center gap-3">
                  {/Android|iPhone|iPad/.test(s.userAgent) ? (
                    <Smartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  ) : (
                    <Laptop className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {deviceLabel(s.userAgent)}{" "}
                      {s.current ? <Badge tone="primary">{trl("This device")}</Badge> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {s.ip} · active {dateLabel(s.lastSeenAt.slice(0, 10))}
                    </span>
                  </span>
                </span>
                {s.current ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Sign out ${deviceLabel(s.userAgent)}`}
                    onClick={() => revokeSession.mutate(s.id)}
                  >
                    {trl("Sign out")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader
          title={trl("API keys")}
          description={trl("Let a script or another app read (or change) your data, as you. Treat a key like a password.")}
          action={
            <Button size="sm" variant="secondary" onClick={() => setDlg("key")}>
              <KeyRound aria-hidden="true" /> New key
            </Button>
          }
        />
        <CardBody>
          {(keys.data?.keys ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{trl("No keys yet.")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {(keys.data?.keys ?? []).map((k) => (
                <li key={k.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {k.name} <code className="text-xs text-muted-foreground">{k.prefix}…</code>{" "}
                      <Badge tone={k.scope === "write" ? "warning" : "neutral"}>
                        {k.scope === "write" ? "Read and change" : "Read only"}
                      </Badge>{" "}
                      {k.revokedAt ? <Badge>{trl("Revoked")}</Badge> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Created {dateLabel(k.createdAt.slice(0, 10))}
                      {k.lastUsedAt
                        ? ` · last used ${dateLabel(k.lastUsedAt.slice(0, 10))}`
                        : " · never used"}
                      {k.expiresAt ? ` · expires ${dateLabel(k.expiresAt.slice(0, 10))}` : ""}
                    </span>
                  </span>
                  {k.revokedAt ? null : (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Revoke ${k.name}`}
                      onClick={() => revokeKey.mutate(k.id)}
                    >
                      {trl("Revoke")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Dialog open={dlg !== null} onOpenChange={(v) => !v && close()}>
        <DialogContent
          title={
            dlg === "password"
              ? o?.passwordSet
                ? "Change password"
                : "Set a password"
              : dlg === "totp-on"
                ? "Turn on two-step sign-in"
                : dlg === "totp-off"
                  ? "Turn off two-step sign-in"
                  : dlg === "codes"
                    ? "New recovery codes"
                    : "New API key"
          }
        >
          {dlg === "password" ? <PasswordForm hasPassword={o?.passwordSet ?? true} onDone={close} /> : null}
          {dlg === "totp-on" ? <TotpSetup onDone={close} /> : null}
          {dlg === "totp-off" ? <TotpOff hasPassword={o?.passwordSet ?? true} onDone={close} /> : null}
          {dlg === "codes" ? <NewRecoveryCodes onDone={close} /> : null}
          {dlg === "key" ? <NewKey onDone={close} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
