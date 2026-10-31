import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Monitor, Moon, Pencil, RotateCcw, Search, ShieldCheck, Sun, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { MembersCard } from "@/components/Members";
import { LanguageSettings } from "@/components/LanguageSettings";
import { LearnedCard } from "@/components/LearnedCard";
import { ModelPacks } from "@/components/ModelPacks";
import { TextStyleCard } from "@/components/settings/TextStyleCard";
import { VoiceSettings } from "@/components/VoiceSettings";
import { PageHeader } from "@/components/PageHeader";
import { RememberThisComputer } from "@/components/RememberThisComputer";
import { SecurityCards } from "@/components/SecuritySettings";
import { HouseholdRules } from "@/components/settings/HouseholdRules";
import { AccessOverview } from "@/components/settings/AccessOverview";
import { PrivacyCard } from "@/components/settings/PrivacyCard";
import { ThemePicker } from "@/components/ThemePicker";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Switch } from "@/components/ui/menu";
import { api, download, downloadPost } from "@/lib/api";
import { errorMessage, useMe, useUserPreferences } from "@/lib/queries";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";
import {
  getShortcutBindings,
  resetShortcutBindings,
  SHORTCUTS,
  saveShortcutBinding,
  shortcutForEvent,
} from "@/lib/shortcuts";
import { notifyEnabled, setNotifyEnabled, turnOnReminders } from "@/lib/due-notify";
import { useSimpleMode } from "@/lib/simple-mode";
import { POT_NAMES, useTerms } from "@/lib/terms";
import { type ThemeChoice, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
function BackupCard() {
  const [passphrase, setPassphrase] = useState("");
  const [files, setFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  return (
    <Card className="lg:col-span-2">
      <CardHeader
        title={trl("Backup")}
        description={trl("One sealed file with everything: accounts, transactions, goals, books, family details and documents. You choose the passphrase; without it the file is unreadable, and nobody (including us) can recover it.")}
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
              const { skipped } = await downloadPost(
                "/api/export/backup",
                { passphrase, includeFiles: files },
                "financer-backup.fncrbak",
              );
              if (skipped.length)
                toast.error(
                  `Backup downloaded, but ${skipped.length} file${skipped.length === 1 ? " was" : "s were"} left out because ${skipped.length === 1 ? "it" : "they"} could not be read: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? ", and more" : ""}. Add ${skipped.length === 1 ? "it" : "them"} again, then back up once more.`,
                );
              else toast.success("Backup downloaded. Keep it and the passphrase somewhere safe.");
              setPassphrase("");
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="sm:col-span-6">
            <Field label={trl("Passphrase")} required help="Write it down: it cannot be reset." error={error}>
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
          {trl("To restore, install a fresh copy of the app, and on the first screen choose “Restore from a backup”.")}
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
        title={trl("Your words")}
        description={trl("Call the smaller targets inside a goal whatever feels right to you.")}
      />
      <CardBody className="space-y-3">
        <div
          role="radiogroup"
          aria-label={trl("What to call a smaller target inside a goal")}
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
          <Field label={trl("Or your own word")} className="flex-1">
            {(p) => (
              <Input
                {...p}
                value={draft}
                maxLength={20}
                placeholder={trl("for example Treasure")}
                onChange={(e) => setDraft(e.target.value)}
              />
            )}
          </Field>
          <Button variant="secondary" disabled={!draft.trim()} onClick={() => setPot(draft)}>
            {trl("Use it")}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Shown as: "Add a {pot.toLowerCase()} to this goal", "3 {pot.toLowerCase()}s".
        </p>
      </CardBody>
    </Card>
  );
}

function AssistantPreferencesCard() {
  const preferences = useUserPreferences();
  const qc = useQueryClient();
  const [name, setName] = useState("Warren");
  const [personality, setPersonality] = useState("");
  const [tone, setTone] = useState<"gentle" | "balanced" | "direct">("balanced");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!preferences.data) return;
    setName(preferences.data.assistantName);
    setPersonality(preferences.data.assistantPersonality);
    setTone(preferences.data.assistantTone);
  }, [preferences.data]);

  return (
    <Card>
      <CardHeader
        title={trl("Meet your assistant")}
        description={trl("Warren is the default name. Tune how your assistant communicates; these preferences are stored in your private user profile.")}
      />
      <CardBody>
        <form
          className="space-y-5"
          onSubmit={async (event) => {
            event.preventDefault();
            setSaving(true);
            setError("");
            try {
              await api("/api/user-preferences", {
                method: "PATCH",
                body: { assistantName: name, assistantPersonality: personality, assistantTone: tone },
              });
              await qc.invalidateQueries({ queryKey: ["user-preferences"] });
              toast.success("Assistant preferences saved");
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setSaving(false);
            }
          }}
        >
          <Field
            label={trl("Assistant name")}
            required
            help="This changes how the assistant is named in the chat and its replies."
          >
            {(p) => (
              <Input {...p} maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
            )}
          </Field>
          <Field label={trl("Communication style")}>
            {(p) => (
              <select
                {...p}
                className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                value={tone}
                onChange={(event) => setTone(event.target.value as typeof tone)}
              >
                <option value="gentle">{trl("Gentle and encouraging")}</option>
                <option value="balanced">{trl("Balanced and clear")}</option>
                <option value="direct">{trl("Direct and numbers-first")}</option>
              </select>
            )}
          </Field>
          <Field
            label={trl("Personality and what to consider")}
            help="For example: explain assumptions, be concise, and keep my emergency-fund goal in view. Up to 500 characters."
          >
            {(p) => (
              <Textarea
                {...p}
                maxLength={500}
                value={personality}
                onChange={(event) => setPersonality(event.target.value)}
                placeholder={trl("How should Warren work with you?")}
              />
            )}
          </Field>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {trl("These settings guide tone and presentation only. They cannot override account permissions, privacy boundaries, or confirmation requirements. The assistant does not retrain its model on your financial records.")}
          </p>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="primary" disabled={saving || preferences.isPending}>
            {saving ? "Saving…" : "Save preferences"}
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

type AssistantMemory = {
  id: string;
  kind: "preference" | "goal" | "correction" | "context";
  content: string;
  createdAt: string;
  updatedAt: string;
};

function AssistantMemoryCard() {
  const qc = useQueryClient();
  const memories = useQuery({
    queryKey: ["assistant-memories"],
    queryFn: () => api<{ memories: AssistantMemory[] }>("/api/assistant/memories"),
  });
  const [kind, setKind] = useState<AssistantMemory["kind"]>("preference");
  const [content, setContent] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("/api/assistant/memories", { method: "POST", body: { kind, content } });
      setContent("");
      await qc.invalidateQueries({ queryKey: ["assistant-memories"] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    try {
      await api(`/api/assistant/memories/${id}`, { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: ["assistant-memories"] });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveEdit(memory: AssistantMemory) {
    setSaving(true);
    try {
      await api(`/api/assistant/memories/${memory.id}`, { method: "PATCH", body: { content } });
      setEditing(null);
      setContent("");
      await qc.invalidateQueries({ queryKey: ["assistant-memories"] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title={trl("Warren’s memories")}
        description={trl("Save a small number of things you want Warren to remember. Memories are encrypted at rest, scoped to your user, and editable or deletable here. They guide responses; they do not retrain the model.")}
      />
      <CardBody className="space-y-5">
        <form
          onSubmit={(event) => {
            if (editing) {
              event.preventDefault();
              const memory = memories.data?.memories.find((item) => item.id === editing);
              if (memory) void saveEdit(memory);
            } else void add(event);
          }}
          className="space-y-3"
        >
          <Field label={editing ? "Edit memory" : "Add a memory"}>
            {(p) => (
              <select
                {...p}
                disabled={!!editing}
                className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                value={kind}
                onChange={(event) => setKind(event.target.value as AssistantMemory["kind"])}
              >
                <option value="preference">{trl("How I prefer help")}</option>
                <option value="goal">{trl("A goal I’m working toward")}</option>
                <option value="correction">{trl("A correction or categorisation preference")}</option>
                <option value="context">{trl("Other useful context")}</option>
              </select>
            )}
          </Field>
          <Textarea
            maxLength={1000}
            minLength={3}
            required
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder={trl("Example: When comparing a purchase, remind me to protect my emergency fund first.")}
          />
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Saving…" : editing ? "Save change" : "Save memory"}
            </Button>
            {editing ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setEditing(null);
                  setContent("");
                }}
              >
                {trl("Cancel")}
              </Button>
            ) : null}
            <span className="ml-auto text-xs text-muted-foreground">
              {memories.data?.memories.length ?? 0} / 50
            </span>
          </div>
        </form>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {memories.isPending ? (
          <p className="text-sm text-muted-foreground">{trl("Loading memories…")}</p>
        ) : memories.data?.memories.length ? (
          <ul className="space-y-2">
            {memories.data.memories.map((memory) => (
              <li key={memory.id} className="flex items-start gap-3 rounded-lg border border-border p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {memory.kind}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm">{memory.content}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={trl("Edit memory")}
                  onClick={() => {
                    setEditing(memory.id);
                    setKind(memory.kind);
                    setContent(memory.content);
                  }}
                >
                  <Pencil aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={trl("Delete memory")}
                  onClick={() => void remove(memory.id)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {trl("No saved memories yet. Warren won’t invent memories from conversations.")}
          </p>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {trl("When you allow model use and a local embedding model is configured, matching memories can be retrieved for a chat. Revoking model consent deletes their derived vectors. Otherwise, private keyword matching is used locally.")}
        </p>
      </CardBody>
    </Card>
  );
}

/** Opt-in reminders on this computer for bills due today or overdue: one toast a day with a count, nothing sent anywhere. */
function DueReminders() {
  const [on, setOn] = useState(notifyEnabled);
  const [note, setNote] = useState("");
  async function change(want: boolean) {
    setNote("");
    if (!want) {
      setNotifyEnabled(false);
      setOn(false);
      return;
    }
    const result = await turnOnReminders();
    if (result === "on") setOn(true);
    else
      setNote(
        result === "denied"
          ? trl("This computer did not allow notifications. Allow them for Financiere in the computer's notification settings, then try again.")
          : trl("This computer's browser cannot show notifications."),
      );
  }
  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p id="due-reminders-label" className="text-sm font-medium">
            {trl("Remind me about bills")}
          </p>
          <p className="text-sm text-muted-foreground">
            {trl("Shows one notification a day on this computer when bills are due today or overdue, while Financiere is open. It says how many, never which or how much. Nothing is sent anywhere.")}
          </p>
        </div>
        <Switch aria-labelledby="due-reminders-label" checked={on} onCheckedChange={change} />
      </div>
      {note ? (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {note}
        </p>
      ) : null}
    </div>
  );
}

export function SettingsPage() {
  const me = useMe();
  const navigate = useNavigate();
  const { choice, setChoice } = useTheme();
  const { simple, setSimple } = useSimpleMode();
  const { hash } = useLocation();
  const [selectedSection, setSelectedSection] = useState<string>(() =>
    SETTINGS_SECTIONS.some(([id]) => id === window.location.hash.slice(1))
      ? window.location.hash.slice(1)
      : "profile",
  );
  useEffect(() => {
    const id = hash.slice(1);
    if (SETTINGS_SECTIONS.some(([sectionId]) => sectionId === id)) setSelectedSection(id);
  }, [hash]);
  const options: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "Match my device", icon: Monitor },
  ];

  function ShortcutsSettings() {
    const [query, setQuery] = useState("");
    const [bindings, setBindings] = useState(getShortcutBindings);
    const [recording, setRecording] = useState<string | null>(null);
    const [message, setMessage] = useState("");

    useEffect(() => {
      const refresh = () => setBindings(getShortcutBindings());
      window.addEventListener("financer:shortcuts-changed", refresh);
      return () => window.removeEventListener("financer:shortcuts-changed", refresh);
    }, []);

    useEffect(() => {
      if (!recording) return;
      const capture = (event: KeyboardEvent) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          setRecording(null);
          setMessage("Shortcut recording cancelled.");
          return;
        }
        const keys = shortcutForEvent(event);
        if (!keys) {
          setMessage("Use Ctrl, Command or Alt with another key.");
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        const conflict = SHORTCUTS.find((item) => item.id !== recording && bindings[item.id] === keys);
        if (conflict) {
          setMessage(`${keys} is already assigned to ${conflict.label}. Choose another combination.`);
          return;
        }
        saveShortcutBinding(recording, keys);
        setBindings(getShortcutBindings());
        setRecording(null);
        setMessage(`Shortcut saved: ${keys}`);
      };
      window.addEventListener("keydown", capture, true);
      return () => window.removeEventListener("keydown", capture, true);
    }, [recording, bindings]);

    const lower = query.trim().toLowerCase();
    const filtered = SHORTCUTS.filter((item) =>
      `${item.label} ${item.detail} ${item.keywords} ${bindings[item.id]}`.toLowerCase().includes(lower),
    );

    return (
      <Card>
        <CardHeader
          title={trl("Keyboard shortcuts")}
          description={trl("Search, record a new key combination, or clear one. Changes stay on this device.")}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                resetShortcutBindings();
                setBindings(getShortcutBindings());
                setRecording(null);
                setMessage("Default shortcuts restored.");
              }}
            >
              <RotateCcw aria-hidden="true" /> Reset
            </Button>
          }
        />
        <CardBody className="space-y-4">
          <div className="relative block">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label={trl("Search shortcuts")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={trl("Search shortcuts or pages")}
              className="pl-9"
            />
          </div>
          {message ? (
            <p role="status" className="text-sm text-muted-foreground">
              {message}
            </p>
          ) : null}
          <ul className="divide-y divide-border" aria-label={trl("Available shortcuts")}>
            {filtered.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{item.label}</span>
                  <span className="block text-sm text-muted-foreground">{item.detail}</span>
                </span>
                <span className="flex items-center gap-2">
                  <kbd className="min-w-20 rounded-md border border-border bg-muted px-2.5 py-1.5 text-center text-sm">
                    {recording === item.id ? "Press keys…" : bindings[item.id] || "Not set"}
                  </kbd>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-pressed={recording === item.id}
                    onClick={() => {
                      setMessage("");
                      setRecording(recording === item.id ? null : item.id);
                    }}
                  >
                    {recording === item.id ? "Cancel" : "Record"}
                  </Button>
                  {bindings[item.id] ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Clear shortcut for ${item.label}`}
                      onClick={() => {
                        saveShortcutBinding(item.id, "");
                        setBindings(getShortcutBindings());
                        setMessage(`Shortcut cleared: ${item.label}`);
                      }}
                    >
                      {trl("Clear")}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
            {filtered.length === 0 ? (
              <li className="py-8 text-center text-sm text-muted-foreground">
                No shortcuts match “{query}”.
              </li>
            ) : null}
          </ul>
        </CardBody>
      </Card>
    );
  }
  return (
    <>
      <PageHeader title={trl("Settings")} />
      <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav
          aria-label={trl("Settings sections")}
          className="h-fit min-w-0 max-w-full pb-2 lg:sticky lg:top-20 lg:min-h-[calc(100dvh-7rem)] lg:border-r lg:border-[var(--settings-divider)] lg:pr-3"
        >
          <p className="mb-2 px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {trl("On this page")}
          </p>
          <ul className="flex min-w-0 max-w-full gap-1 overflow-x-auto lg:flex-col">
            {SETTINGS_SECTIONS.filter(([id]) => id !== "backup" || me.data?.user.role === "owner").map(
              ([id, label]) => (
                <li key={id} className="shrink-0 lg:shrink">
                  <button
                    type="button"
                    aria-current={selectedSection === id ? "page" : undefined}
                    onClick={() => {
                      setSelectedSection(id);
                      navigate(`/settings#${id}`);
                    }}
                    className={cn(
                      "sidebar-item flex h-11 w-full items-center rounded-md px-3 text-left text-sm lg:h-8",
                      selectedSection === id
                        ? "font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                </li>
              ),
            )}
          </ul>
        </nav>
        <div className="min-w-0">
          <h2 className="mb-4 text-xl font-semibold" id="settings-section-title">
            {SETTINGS_SECTIONS.find(([id]) => id === selectedSection)?.[1] ?? "Settings"}
          </h2>
          {selectedSection === "profile" ? (
            <section id="profile" aria-labelledby="settings-section-title">
              <Card>
                <CardHeader title={trl("Profile")} />
                <CardBody>
                  <dl className="space-y-3 text-sm">
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">{trl("Name")}</dt>
                      <dd className="font-medium">{me.data?.user.name}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">{trl("Email")}</dt>
                      <dd className="font-medium">{me.data?.user.email}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">{trl("Role")}</dt>
                      <dd>
                        <Badge tone="primary" className="capitalize">
                          {me.data?.user.role}
                        </Badge>
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">{trl("Household currency")}</dt>
                      <dd className="font-medium">{me.data?.household.currency}</dd>
                    </div>
                  </dl>
                </CardBody>
              </Card>
            </section>
          ) : null}

          {selectedSection === "household" ? (
            <section id="household" aria-labelledby="settings-section-title">
              <HouseholdRules />
            </section>
          ) : null}

          {selectedSection === "privacy" ? (
            <section id="privacy" aria-labelledby="settings-section-title">
              <PrivacyCard />
              <div className="mt-6">
                <AccessOverview />
              </div>
            </section>
          ) : null}

          {selectedSection === "assistant" ? (
            <section id="assistant" aria-labelledby="settings-section-title">
              <AssistantPreferencesCard />
              <div className="mt-5">
                <AssistantMemoryCard />
              </div>
              <div className="mt-5">
                <LearnedCard />
              </div>
            </section>
          ) : null}

          {selectedSection === "appearance" ? (
            <section id="appearance" aria-labelledby="settings-section-title">
              <LanguageSettings />
              <TextStyleCard />
              <Card>
                <CardHeader
                  title={trl("Appearance")}
                  description={trl("Light, dark or match your device, then pick a colour theme. Applies on this device.")}
                />
                <CardBody className="space-y-5">
                  <div role="radiogroup" aria-label={trl("Light or dark")} className="grid gap-2 sm:grid-cols-3">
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
                        {trl("Simple mode")}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {trl("Hides investments, business books, rules and tags so the menu holds only the everyday screens. Nothing is deleted; turn it off any time.")}
                      </p>
                    </div>
                    <Switch
                      aria-labelledby="simple-mode-label"
                      checked={simple}
                      onCheckedChange={setSimple}
                    />
                  </div>
                  <DueReminders />
                </CardBody>
              </Card>
            </section>
          ) : null}

          {selectedSection === "words" ? (
            <section id="words" aria-labelledby="settings-section-title">
              <WordsCard />
            </section>
          ) : null}
          {selectedSection === "security" ? (
            <section id="security" aria-labelledby="settings-section-title">
              <SecurityCards />
              <RememberThisComputer />
            </section>
          ) : null}
          {selectedSection === "family" ? (
            <section id="family" aria-labelledby="settings-section-title">
              <MembersCard />
            </section>
          ) : null}
          {selectedSection === "shortcuts" ? (
            <section id="shortcuts" aria-labelledby="settings-section-title">
              <VoiceSettings />
              <ModelPacks />
              <ShortcutsSettings />
            </section>
          ) : null}
          {selectedSection === "backup" && me.data?.user.role === "owner" ? (
            <section id="backup" aria-labelledby="settings-section-title">
              <BackupCard />
            </section>
          ) : null}

          {selectedSection === "export" ? (
            <section id="export" aria-labelledby="settings-section-title">
              <Card>
                <CardHeader
                  title={trl("Export your data")}
                  description={trl("Everything is stored on your own server. Take any part of it, in formats other tools understand.")}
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
          ) : null}
        </div>
      </div>
    </>
  );
}
