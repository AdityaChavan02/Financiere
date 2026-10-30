import { DEFAULT_CURRENCY, LoginInput, RegisterInput } from "@financer/core";
import { startAuthentication } from "@simplewebauthn/browser";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Fingerprint, KeyRound, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { Logo, ThemeMenu } from "@/components/AppShell";
import { AuthLanguage } from "@/components/AuthLanguage";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { ApiError, api } from "@/lib/api";
import { useProductName } from "@/lib/brand";
import { useDesktopStatus } from "@/lib/desktop";
import { qk, useAuthStatus, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
function AuthFrame({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const product = useProductName();
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr_auto] bg-background">
      <header className="flex items-center justify-between px-5 py-4">
        <div className="flex items-center gap-2.5">
          <Logo />
          <span className="text-lg font-semibold tracking-tight">{product}</span>
        </div>
        <div className="flex items-center gap-2">
          <AuthLanguage />
          <ThemeMenu />
        </div>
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
        {trl("Your records are private to your household.")}
      </footer>
    </div>
  );
}

/** Currencies offered at sign-up; the household can hold accounts in any other later. */
const SIGNUP_CURRENCIES = [
  { value: "INR", label: "Indian rupee (INR)" },
  { value: "USD", label: "US dollar (USD)" },
  { value: "GBP", label: "British pound (GBP)" },
  { value: "EUR", label: "Euro (EUR)" },
  { value: "AED", label: "UAE dirham (AED)" },
  { value: "SGD", label: "Singapore dollar (SGD)" },
  { value: "AUD", label: "Australian dollar (AUD)" },
  { value: "CAD", label: "Canadian dollar (CAD)" },
];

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
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const desktop = useDesktopStatus();
  const [remember, setRemember] = useState(false);
  const [params] = useSearchParams();
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  const sso = useQuery({
    queryKey: ["sso-config"],
    queryFn: () => api<{ enabled: boolean; name: string }>("/api/auth/sso/config"),
    staleTime: 5 * 60_000,
  });
  const ssoProblem = SSO_PROBLEMS[params.get("sso") ?? ""];
  const passkeys = typeof window !== "undefined" && "PublicKeyCredential" in window;

  useEffect(() => {
    if (status.data?.needsSetup) navigate("/setup", { replace: true });
  }, [status.data, navigate]);

  // a sign-in remembered from last time only counts once the server has confirmed it this time
  if (me.isSuccess && !me.isFetching && me.data) return <Navigate to={from} replace />;

  /** Only in the Windows app, and only if ticked: a failure here never stops the sign-in itself. */
  async function rememberIfAsked() {
    if (!remember || !desktop.data?.enabled) return;
    await api("/api/desktop/remember", { method: "POST", body: {} }).catch(() => {});
  }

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
      const r = await api<{ ok: true; mfaRequired?: boolean; challenge?: string }>("/api/auth/login", {
        method: "POST",
        body: parsed.data,
      });
      if (r.mfaRequired && r.challenge) {
        setChallenge(r.challenge);
        return;
      }
      await rememberIfAsked();
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await api("/api/auth/mfa", { method: "POST", body: { challenge, code } });
      await rememberIfAsked();
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === "challenge_expired") {
        setChallenge(null);
        setCode("");
      }
      setError(err instanceof ApiError ? err.message : "Could not sign in. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function withPasskey() {
    setError(undefined);
    setBusy(true);
    try {
      const { options, handle } = await api<{
        options: Parameters<typeof startAuthentication>[0]["optionsJSON"];
        handle: string;
      }>("/api/auth/passkey/options", { method: "POST", body: {} });
      const response = await startAuthentication({ optionsJSON: options });
      await api("/api/auth/passkey/verify", { method: "POST", body: { handle, response } });
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate(from, { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (!/cancel|abort|NotAllowed|timed out/i.test(msg))
        setError(err instanceof ApiError ? err.message : "That passkey was not accepted.");
    } finally {
      setBusy(false);
    }
  }

  if (challenge) {
    return (
      <AuthFrame title={trl("One more step")} subtitle="Enter the 6 digits from your authenticator app.">
        <form onSubmit={submitCode} className="space-y-4" noValidate>
          <Field
            label={trl("Code")}
            required
            error={error}
            help="Lost your phone? Use one of your recovery codes instead."
          >
            {(p) => (
              <Input
                {...p}
                inputMode="text"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoFocus
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            loading={busy}
            disabled={code.trim().length < 6}
          >
            {trl("Verify")}
          </Button>
          <button
            type="button"
            className="min-h-11 w-full cursor-pointer text-sm text-muted-foreground hover:text-foreground"
            onClick={() => {
              setChallenge(null);
              setCode("");
              setError(undefined);
            }}
          >
            {trl("Back")}
          </button>
        </form>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title={trl("Welcome back")} subtitle="Sign in to see where your money stands.">
      {ssoProblem ? (
        <p role="alert" className="mb-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {ssoProblem}
        </p>
      ) : null}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={trl("Email")} required>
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
        <Field label={trl("Password")} required error={error}>
          {(p) => (
            <PasswordInput
              {...p}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        {desktop.data?.enabled ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-[var(--brand)]"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Remember me on this computer
          </label>
        ) : null}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {trl("Sign in")}
        </Button>
      </form>
      {passkeys || sso.data?.enabled ? (
        <div className="mt-5 space-y-3 border-t border-border pt-5">
          {passkeys ? (
            <Button
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={busy}
              onClick={() => void withPasskey()}
            >
              <Fingerprint aria-hidden="true" /> Sign in with a passkey
            </Button>
          ) : null}
          {sso.data?.enabled ? (
            <Button asChild variant="secondary" size="lg" className="w-full">
              <a href="/api/auth/sso/start">
                <KeyRound aria-hidden="true" /> Continue with {sso.data.name}
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
      {status.data?.registrationOpen && !status.data.needsSetup ? (
        <p className="mt-5 border-t border-border pt-5 text-center text-sm text-muted-foreground">
          New here?{" "}
          <Link to="/setup" className="font-medium text-primary-text underline">
            {trl("Create your own account")}
          </Link>
        </p>
      ) : null}
    </AuthFrame>
  );
}

const SSO_PROBLEMS: Record<string, string> = {
  not_invited:
    "That account is not part of this household. Ask the owner to invite the email address you signed in with.",
  disabled: "This account has been turned off. Ask the household owner.",
  expired: "That sign-in took too long. Please try again.",
  error: "Single sign-on did not work. Please try again, or sign in with your password.",
  cancelled: "Sign-in was cancelled.",
  off: "Single sign-on is not set up.",
};

/** Joining by invitation link: choose a name and password; the role and email were set by the inviter. */
export function JoinPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const inv = useQuery({
    queryKey: ["invitation", token],
    queryFn: () =>
      api<{ valid: boolean; email?: string; role?: string; household?: string }>("/api/auth/invitation", {
        query: { token },
      }),
    enabled: token.length > 0,
    retry: false,
  });

  if (!token || (inv.data && !inv.data.valid)) {
    return (
      <AuthFrame
        title={trl("This invitation is no longer valid")}
        subtitle="Ask the person who invited you for a new link."
      >
        <Button asChild variant="secondary" className="w-full">
          <a href="/login">{trl("Go to sign in")}</a>
        </Button>
      </AuthFrame>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter your name.");
    if (password.length < 12) return setError("Use at least 12 characters.");
    setBusy(true);
    setError(undefined);
    try {
      await api("/api/auth/accept-invitation", {
        method: "POST",
        body: { token, name: name.trim(), password },
      });
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not join. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame
      title={inv.data?.household ? `Join ${inv.data.household}` : "Join"}
      subtitle={inv.data?.email ? `You were invited as ${inv.data.email}.` : "Choose your name and password."}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={trl("Your name")} required>
          {(p) => (
            <Input
              {...p}
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          )}
        </Field>
        <Field label={trl("Choose a password")} required help="At least 12 characters." error={error}>
          {(p) => (
            <PasswordInput
              {...p}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {trl("Join")}
        </Button>
      </form>
    </AuthFrame>
  );
}

/** A reset link issued by the household owner or an admin. */
export function ResetPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 12) return setError("Use at least 12 characters.");
    setBusy(true);
    setError(undefined);
    try {
      await api("/api/auth/reset-password", { method: "POST", body: { token, password } });
      navigate("/login", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reset. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame
      title={trl("Choose a new password")}
      subtitle="You will be signed out everywhere, then sign in with it."
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={trl("New password")} required help="At least 12 characters." error={error}>
          {(p) => (
            <PasswordInput
              {...p}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={!token}>
          {trl("Set password")}
        </Button>
      </form>
    </AuthFrame>
  );
}

export function SetupPage() {
  const me = useMe();
  const status = useAuthStatus();
  const product = useProductName();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [values, setValues] = useState({
    householdName: "",
    name: "",
    email: "",
    password: "",
    currency: DEFAULT_CURRENCY,
    acceptNotice: false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  if (me.isSuccess && !me.isFetching && me.data) return <Navigate to="/" replace />;
  // a private install lets only the first person create a household; a hosted one lets anyone sign up
  if (status.data && !status.data.registrationOpen) return <Navigate to="/login" replace />;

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
    // when anyone may sign up, the terms and privacy notice must be accepted
    if (status.data?.registrationMode === "open" && !values.acceptNotice) {
      setErrors({ acceptNotice: "Please accept the terms and privacy notice to continue." });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await api("/api/auth/register", { method: "POST", body: parsed.data });
      try {
        localStorage.setItem("financiere.onboarding.pending", "1");
      } catch {
        /* signup still continues to the guided setup if browser storage is unavailable */
      }
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate("/welcome", { replace: true });
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not create your household. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <AuthFrame
      title={status.data?.needsSetup ? `Set up ${product}` : "Create your account"}
      subtitle="Create your household. This takes under a minute."
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field
          label={trl("Household name")}
          help="For example: your family's name, or your business name."
          error={errors.householdName}
          required
        >
          {(p) => <Input {...p} value={values.householdName} onChange={set("householdName")} autoFocus />}
        </Field>
        <Field label={trl("Your name")} error={errors.name} required>
          {(p) => <Input {...p} autoComplete="name" value={values.name} onChange={set("name")} />}
        </Field>
        <Field label={trl("Currency")} help="Your main currency. You can add accounts in others later.">
          {(p) => (
            <Select
              {...p}
              value={values.currency}
              onValueChange={(c) => setValues((v) => ({ ...v, currency: c }))}
              options={SIGNUP_CURRENCIES}
            />
          )}
        </Field>
        <Field label={trl("Email")} error={errors.email} required>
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
          label={trl("Password")}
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
        <div>
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={values.acceptNotice}
              onChange={(e) => setValues((v) => ({ ...v, acceptNotice: e.target.checked }))}
              aria-describedby={errors.acceptNotice ? "notice-error" : undefined}
            />
            <span>
              {trl("I accept the terms and the privacy notice. My records stay private to my household, and I can export or erase them at any time.")}
            </span>
          </label>
          {errors.acceptNotice ? (
            <p id="notice-error" role="alert" className="mt-1 text-sm text-danger">
              {errors.acceptNotice}
            </p>
          ) : null}
        </div>
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {trl("Create household")}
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
          className="min-h-11 cursor-pointer text-sm font-medium text-primary-text underline-offset-4 hover:underline"
          onClick={() => setOpen(true)}
        >
          {trl("Restore from a backup instead")}
        </button>
      ) : (
        <form onSubmit={restore} className="space-y-4" noValidate>
          <p className="text-sm text-muted-foreground">
            {trl("Choose the backup file and its passphrase. Your accounts, people and documents come back exactly as they were, and you sign in with your old email and password.")}
          </p>
          <Field label={trl("Backup file")} required>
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
          <Field label={trl("Passphrase")} required error={error}>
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
              {trl("Restore")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {trl("Cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
