import { LoginInput, RegisterInput } from "@financer/core";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { Logo, ThemeMenu } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api";
import { qk, useAuthStatus, useMe } from "@/lib/queries";

function AuthFrame({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr_auto] bg-background">
      <header className="flex items-center justify-between px-5 py-4">
        <div className="flex items-center gap-2.5">
          <Logo />
          <span className="text-lg font-semibold tracking-tight">Financer</span>
        </div>
        <ThemeMenu />
      </header>
      <main id="main" className="mx-auto grid w-full max-w-md place-items-center px-5 py-8">
        <div className="w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-muted-foreground">{subtitle}</p>
          <Card className="mt-6 p-6">{children}</Card>
        </div>
      </main>
      <footer className="flex items-center justify-center gap-2 px-5 py-5 text-sm text-muted-foreground">
        <ShieldCheck className="size-4" aria-hidden="true" />
        Your data stays on your own server.
      </footer>
    </div>
  );
}

function PasswordInput(props: React.ComponentProps<typeof Input>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={show ? "text" : "password"} className="pr-11" />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? "Hide password" : "Show password"}
        aria-pressed={show}
        className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground"
      >
        {show ? (
          <EyeOff className="size-4" aria-hidden="true" />
        ) : (
          <Eye className="size-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export function LoginPage() {
  const me = useMe();
  const status = useAuthStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  useEffect(() => {
    if (status.data?.needsSetup) navigate("/setup", { replace: true });
  }, [status.data, navigate]);

  if (me.data) return <Navigate to={from} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    const parsed = LoginInput.safeParse({ email, password });
    if (!parsed.success) {
      setError("Enter your email address and password.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/auth/login", { method: "POST", body: parsed.data });
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Welcome back" subtitle="Sign in to see where your money stands.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" required>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="username"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
            />
          )}
        </Field>
        <Field label="Password" required error={error}>
          {(p) => (
            <PasswordInput
              {...p}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          Sign in
        </Button>
      </form>
    </AuthFrame>
  );
}

export function SetupPage() {
  const me = useMe();
  const status = useAuthStatus();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [values, setValues] = useState({
    householdName: "",
    name: "",
    email: "",
    password: "",
    currency: "INR",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  if (me.data) return <Navigate to="/" replace />;
  if (status.data && !status.data.needsSetup) return <Navigate to="/login" replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(undefined);
    const parsed = RegisterInput.safeParse(values);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api("/api/auth/register", { method: "POST", body: parsed.data });
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate("/", { replace: true });
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not create your household. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <AuthFrame title="Set up Financer" subtitle="Create your household. This takes under a minute.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field
          label="Household name"
          help="For example: Chavan family, or your business name."
          error={errors.householdName}
          required
        >
          {(p) => <Input {...p} value={values.householdName} onChange={set("householdName")} autoFocus />}
        </Field>
        <Field label="Your name" error={errors.name} required>
          {(p) => <Input {...p} autoComplete="name" value={values.name} onChange={set("name")} />}
        </Field>
        <Field label="Email" error={errors.email} required>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="username"
              inputMode="email"
              value={values.email}
              onChange={set("email")}
            />
          )}
        </Field>
        <Field
          label="Password"
          help="At least 12 characters. A few random words works well."
          error={errors.password}
          required
        >
          {(p) => (
            <PasswordInput
              {...p}
              autoComplete="new-password"
              value={values.password}
              onChange={set("password")}
            />
          )}
        </Field>
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          Create household
        </Button>
      </form>
      <RestorePanel />
    </AuthFrame>
  );
}

/** Disaster recovery: a fresh install can take a sealed backup instead of starting empty. */
function RestorePanel() {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const navigate = useNavigate();
  const qc = useQueryClient();

  async function restore(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose the backup file");
    if (!passphrase) return setError("Enter the passphrase you chose when you made the backup");
    setBusy(true);
    setError(undefined);
    try {
      const form = new FormData();
      form.append("passphrase", passphrase);
      form.append("file", file);
      const res = await fetch("/api/restore", {
        method: "POST",
        body: form,
        headers: { "X-Financer-CSRF": "1" },
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok)
        throw new ApiError(res.status, "restore_failed", data.error?.message ?? "The restore failed");
      await qc.invalidateQueries();
      navigate("/login", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The restore failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 border-t border-border pt-4">
      {!open ? (
        <button
          type="button"
          className="min-h-11 cursor-pointer text-sm font-medium text-primary underline-offset-4 hover:underline"
          onClick={() => setOpen(true)}
        >
          Restore from a backup instead
        </button>
      ) : (
        <form onSubmit={restore} className="space-y-4" noValidate>
          <p className="text-sm text-muted-foreground">
            Choose the backup file and its passphrase. Your accounts, people and documents come back exactly
            as they were, and you sign in with your old email and password.
          </p>
          <Field label="Backup file" required>
            {(p) => (
              <input
                {...p}
                type="file"
                accept=".fncrbak"
                className="block w-full text-sm"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            )}
          </Field>
          <Field label="Passphrase" required error={error}>
            {(p) => (
              <Input
                {...p}
                type="password"
                autoComplete="off"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={busy}>
              Restore
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
