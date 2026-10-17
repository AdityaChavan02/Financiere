import { Download, Monitor, Moon, ShieldCheck, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { MembersCard } from "@/components/Members";
import { PageHeader } from "@/components/PageHeader";
import { SecurityCards } from "@/components/SecuritySettings";
import { HouseholdRules } from "@/components/settings/HouseholdRules";
import { PrivacyCard } from "@/components/settings/PrivacyCard";
import { ThemePicker } from "@/components/ThemePicker";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Switch } from "@/components/ui/menu";
import { download, downloadPost } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/queries";
import { useSimpleMode } from "@/lib/simple-mode";
import { POT_NAMES, useTerms } from "@/lib/terms";
import { type ThemeChoice, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const SETTINGS_SECTIONS = [
  ["profile", "Profile"],
  ["household", "Household"],
  ["privacy", "Privacy and AI"],
  ["appearance", "Appearance"],
  ["words", "Your words"],
  ["security", "Security"],
  ["family", "People"],
  ["backup", "Backup"],
  ["export", "Export"],
] as const;

function BackupCard() {
  const [passphrase, setPassphrase] = useState("");
  const [files, setFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  return (
    <Card className="lg:col-span-2">
      <CardHeader
        title="Backup"
        description="One sealed file with everything: accounts, transactions, goals, books, family details and documents. You choose the passphrase; without it the file is unreadable, and nobody (including us) can recover it."
      />
      <CardBody>
        <form
          noValidate
          className="grid gap-4 sm:grid-cols-12"
          onSubmit={async (e) => {
            e.preventDefault();
            if (passphrase.length < 10)
              return setError("Use at least 10 characters. A few random words works well.");
            setError(undefined);
            setBusy(true);
            try {
              await downloadPost(
                "/api/export/backup",
                { passphrase, includeFiles: files },
                "financer-backup.fncrbak",
              );
              toast.success("Backup downloaded. Keep it and the passphrase somewhere safe.");
              setPassphrase("");
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="sm:col-span-6">
            <Field label="Passphrase" required help="Write it down: it cannot be reset." error={error}>
              {(p) => (
                <Input
                  {...p}
                  type="password"
                  autoComplete="new-password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                />
              )}
            </Field>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 self-end text-sm sm:col-span-4">
            <input
              type="checkbox"
              className="size-4 accent-[var(--primary)]"
              checked={files}
              onChange={(e) => setFiles(e.target.checked)}
            />
            Include documents and receipts
          </label>
          <div className="flex items-end sm:col-span-2">
            <Button type="submit" variant="primary" className="w-full" loading={busy}>
              <ShieldCheck aria-hidden="true" /> Back up
            </Button>
          </div>
        </form>
        <p className="mt-3 text-xs text-muted-foreground">
          To restore, install a fresh copy of the app, and on the first screen choose “Restore from a backup”.
        </p>
      </CardBody>
    </Card>
  );
}

/** What the smaller targets inside a goal are called. Only the label changes, never the data. */
function WordsCard() {
  const { pot, setPot } = useTerms();
  const custom = !POT_NAMES.includes(pot as (typeof POT_NAMES)[number]);
  const [draft, setDraft] = useState(custom ? pot : "");
  return (
    <Card id="words" className="scroll-mt-20">
      <CardHeader
        title="Your words"
        description="Call the smaller targets inside a goal whatever feels right to you."
      />
      <CardBody className="space-y-3">
        <div
          role="radiogroup"
          aria-label="What to call a smaller target inside a goal"
          className="flex flex-wrap gap-2"
        >
          {POT_NAMES.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={pot === n}
              onClick={() => setPot(n)}
              className={cn(
                "min-h-10 cursor-pointer rounded-md border px-4 text-sm font-medium",
                pot === n
                  ? "border-primary bg-primary-soft text-primary-text"
                  : "border-border hover:bg-accent",
              )}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="flex max-w-sm items-end gap-2">
          <Field label="Or your own word" className="flex-1">
            {(p) => (
              <Input
                {...p}
                value={draft}
                maxLength={20}
                placeholder="for example Treasure"
                onChange={(e) => setDraft(e.target.value)}
              />
            )}
          </Field>
          <Button variant="secondary" disabled={!draft.trim()} onClick={() => setPot(draft)}>
            Use it
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Shown as: "Add a {pot.toLowerCase()} to this goal", "3 {pot.toLowerCase()}s".
        </p>
      </CardBody>
    </Card>
  );
}

export function SettingsPage() {
  const me = useMe();
  const { choice, setChoice } = useTheme();
  const { simple, setSimple } = useSimpleMode();
  const { hash } = useLocation();
  // a link like /settings#appearance should land on that card
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [hash]);
  const options: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "Match my device", icon: Monitor },
  ];
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="h-fit min-w-0 max-w-full lg:sticky lg:top-20">
          <p className="mb-2 px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            On this page
          </p>
          <ul className="flex min-w-0 max-w-full gap-1 overflow-x-auto lg:flex-col">
            {SETTINGS_SECTIONS.map(([id, label]) => (
              <li key={id} className="shrink-0 lg:shrink">
                <a
                  href={`#${id}`}
                  className="flex min-h-10 items-center rounded-md px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-6">
          <section id="profile" className="scroll-mt-20">
            <Card>
              <CardHeader title="Profile" />
              <CardBody>
                <dl className="space-y-3 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Name</dt>
                    <dd className="font-medium">{me.data?.user.name}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Email</dt>
                    <dd className="font-medium">{me.data?.user.email}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Role</dt>
                    <dd>
                      <Badge tone="primary" className="capitalize">
                        {me.data?.user.role}
                      </Badge>
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Household currency</dt>
                    <dd className="font-medium">{me.data?.household.currency}</dd>
                  </div>
                </dl>
              </CardBody>
            </Card>
          </section>

          <section id="household" className="scroll-mt-20">
            <HouseholdRules />
          </section>

          <section data-settings-section="privacy" className="scroll-mt-20">
            <PrivacyCard />
          </section>

          <section id="appearance" className="scroll-mt-20">
            <Card>
              <CardHeader
                title="Appearance"
                description="Light, dark or match your device, then pick a colour theme. Applies on this device."
              />
              <CardBody className="space-y-5">
                <div role="radiogroup" aria-label="Light or dark" className="grid gap-2 sm:grid-cols-3">
                  {options.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={choice === o.value}
                      onClick={() => setChoice(o.value)}
                      className={cn(
                        "flex min-h-20 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 text-sm font-medium transition-colors",
                        choice === o.value
                          ? "border-primary bg-primary-soft text-primary-text"
                          : "border-border hover:bg-accent",
                      )}
                    >
                      <o.icon className="size-5" aria-hidden="true" />
                      {o.label}
                    </button>
                  ))}
                </div>
                <ThemePicker />
                <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
                  <div>
                    <p id="simple-mode-label" className="text-sm font-medium">
                      Simple mode
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Hides investments, business books, rules and tags so the menu holds only the everyday
                      screens. Nothing is deleted; turn it off any time.
                    </p>
                  </div>
                  <Switch aria-labelledby="simple-mode-label" checked={simple} onCheckedChange={setSimple} />
                </div>
              </CardBody>
            </Card>
          </section>

          <section id="words" className="scroll-mt-20">
            <WordsCard />
          </section>
          <section id="security" className="scroll-mt-20">
            <SecurityCards />
          </section>
          <section id="family" className="scroll-mt-20">
            <MembersCard />
          </section>
          {me.data?.user.role === "owner" ? (
            <section id="backup" className="scroll-mt-20">
              <BackupCard />
            </section>
          ) : null}

          <section id="export" className="scroll-mt-20">
            <Card>
              <CardHeader
                title="Export your data"
                description="Everything is stored on your own server. Take any part of it, in formats other tools understand."
              />
              <CardBody className="flex flex-wrap gap-2">
                {(
                  [
                    ["/api/export/transactions.xlsx", "financer-transactions.xlsx", "Transactions (Excel)"],
                    ["/api/export/transactions.csv", "financer-transactions.csv", "Transactions (CSV)"],
                    ["/api/export/transactions.qif", "financer-transactions.qif", "Transactions (QIF)"],
                    ["/api/export/accounts.csv", "financer-accounts.csv", "Accounts"],
                    ["/api/export/categories.csv", "financer-categories.csv", "Categories"],
                    ["/api/export/merchants.csv", "financer-merchants.csv", "Merchants"],
                    ["/api/export/rules.csv", "financer-rules.csv", "Rules"],
                    ["/api/export/trades.csv", "financer-trades.csv", "Trades"],
                  ] as const
                ).map(([url, name, label]) => (
                  <Button
                    key={url}
                    variant="secondary"
                    onClick={() => void download(url, name).catch((e) => toast.error(errorMessage(e)))}
                  >
                    <Download aria-hidden="true" /> {label}
                  </Button>
                ))}
              </CardBody>
            </Card>
          </section>
        </div>
      </div>
    </>
  );
}
