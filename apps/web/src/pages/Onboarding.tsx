import { detectHeaderRow } from "@financer/core";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileSpreadsheet,
  Heart,
  Landmark,
  LockKeyhole,
  Moon,
  Sparkles,
  Sun,
  Upload,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { upload } from "@/lib/api";
import { qk, useMe } from "@/lib/queries";
import { useSimpleMode } from "@/lib/simple-mode";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const BANKS = [
  "State Bank of India",
  "HDFC Bank",
  "ICICI Bank",
  "Axis Bank",
  "Kotak Mahindra Bank",
  "Bank of Baroda",
  "Punjab National Bank",
  "Canara Bank",
  "Union Bank of India",
  "Indian Bank",
  "Bank of India",
  "IndusInd Bank",
  "IDFC FIRST Bank",
  "Yes Bank",
  "Federal Bank",
  "AU Small Finance Bank",
  "IDBI Bank",
  "Central Bank of India",
  "Indian Overseas Bank",
  "UCO Bank",
  "Bank of Maharashtra",
  "Punjab & Sind Bank",
  "RBL Bank",
  "Bandhan Bank",
  "Other / not listed",
];
const STEPS = [
  "Your starting point",
  "Your banks",
  "Statement preview",
  "What to track",
  "Your preferences",
  "You’re ready",
];
const ACCOUNT_TYPES = ["Savings", "Current", "Loan", "Demat", "Fixed deposit", "Credit card", "Other"];
const TRACK_AREAS = [
  ["spending", "Everyday spending and budgets"],
  ["goals", "Savings goals"],
  ["holdings", "Investments and holdings"],
  ["property", "Property and vehicles"],
  ["loans", "Loans and other balances"],
  ["policies", "Insurance and policies"],
] as const;
const BANK_MARKS: Record<string, { mark: string; color: string; surface: string }> = {
  "State Bank of India": { mark: "SBI", color: "#2856a3", surface: "#e8effb" },
  "HDFC Bank": { mark: "H", color: "#0757a5", surface: "#e7f0fb" },
  "ICICI Bank": { mark: "i", color: "#c74432", surface: "#fff0e8" },
  "Axis Bank": { mark: "A", color: "#8a246e", surface: "#f8eaf4" },
  "Kotak Mahindra Bank": { mark: "K", color: "#b32131", surface: "#fbeaec" },
  "Bank of Baroda": { mark: "BoB", color: "#bd3428", surface: "#fff0e8" },
  "Punjab National Bank": { mark: "PNB", color: "#a72b34", surface: "#fbeaec" },
  "Canara Bank": { mark: "C", color: "#087c59", surface: "#e7f5ef" },
  "Union Bank of India": { mark: "U", color: "#a92d42", surface: "#fbeaec" },
  "Indian Bank": { mark: "IB", color: "#185da8", surface: "#e7f0fb" },
  "Bank of India": { mark: "BOI", color: "#c23b2a", surface: "#fff0e8" },
  "IndusInd Bank": { mark: "I", color: "#762d79", surface: "#f5eaf6" },
  "IDFC FIRST Bank": { mark: "IDFC", color: "#a32e31", surface: "#fbeaec" },
  "Yes Bank": { mark: "YES", color: "#176c9b", surface: "#e7f3f8" },
  "Federal Bank": { mark: "F", color: "#17659d", surface: "#e7f0fb" },
  "AU Small Finance Bank": { mark: "AU", color: "#7d4e9b", surface: "#f2ebf8" },
  "IDBI Bank": { mark: "IDBI", color: "#1f5898", surface: "#e7f0fb" },
  "Central Bank of India": { mark: "CB", color: "#24704a", surface: "#e9f4eb" },
  "Indian Overseas Bank": { mark: "IOB", color: "#2865a8", surface: "#e7f0fb" },
  "UCO Bank": { mark: "UCO", color: "#bf4a26", surface: "#fff0e8" },
  "Bank of Maharashtra": { mark: "BoM", color: "#ae2832", surface: "#fbeaec" },
  "Punjab & Sind Bank": { mark: "PSB", color: "#2466a0", surface: "#e7f0fb" },
  "RBL Bank": { mark: "RBL", color: "#ae262f", surface: "#fbeaec" },
  "Bandhan Bank": { mark: "B", color: "#9c2a36", surface: "#fbeaec" },
};
const QUOTES = [
  {
    text: "The world is full of foolish gamblers, and they will not do as well as the patient investor.",
    by: "Charlie Munger · quoted by Warren Buffett",
    href: "https://www.berkshirehathaway.com/letters/2022ltr.pdf",
  },
  {
    text: "Our favorite holding period is forever.",
    by: "Warren Buffett · Berkshire Hathaway 1988 letter",
    href: "https://www.berkshirehathaway.com/letters/1988.html",
  },
  {
    text: "We can afford to lose money—even a lot of money. But we can’t afford to lose reputation—even a shred of reputation.",
    by: "Warren Buffett · 2010 managers’ memo",
    href: "https://www.berkshirehathaway.com/letters/2010ltr.pdf",
  },
];
const FALLBACK_QUOTE = {
  text: "Our favorite holding period is forever.",
  by: "Warren Buffett · Berkshire Hathaway 1988 letter",
  href: "https://www.berkshirehathaway.com/letters/1988.html",
};
type ParsedFile = { filename: string; rows: (string | number | null)[][]; truncated: boolean };
type SetupState = {
  complete: boolean;
  skipped: number[];
  banks: string[];
  bankAccounts: Record<string, string[]>;
  trackedAreas: string[];
  goal: string;
  style: string;
  customGoal?: string;
  fileName?: string;
};

function readSetup(userId: string): SetupState {
  try {
    const stored = localStorage.getItem(`financiere.onboarding.${userId}`);
    if (stored)
      return {
        complete: false,
        skipped: [],
        banks: [],
        bankAccounts: {},
        trackedAreas: [],
        goal: "",
        style: "balanced",
        ...JSON.parse(stored),
      };
  } catch {
    /* storage may be unavailable */
  }
  return {
    complete: false,
    skipped: [],
    banks: [],
    bankAccounts: {},
    trackedAreas: [],
    goal: "",
    style: "balanced",
  };
}
function saveSetup(userId: string, state: SetupState) {
  try {
    localStorage.setItem(`financiere.onboarding.${userId}`, JSON.stringify(state));
  } catch {
    /* current session still works */
  }
}

export function OnboardingPage() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const theme = useTheme();
  const simpleMode = useSimpleMode();
  const inputRef = useRef<HTMLInputElement>(null);
  const userId = me.data?.user.id ?? "new-user";
  const [setup, setSetup] = useState<SetupState>(() => readSetup(userId));
  const [step, setStep] = useState(() => readSetup(userId).skipped[0] ?? 0);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const header = useMemo(() => (file ? detectHeaderRow(file.rows) : 0), [file]);
  const firstName = me.data?.user.name.trim().split(/\s+/)[0] ?? "there";
  const quote = QUOTES[step % QUOTES.length] ?? FALLBACK_QUOTE;

  function update(next: Partial<SetupState>) {
    setSetup((current) => {
      const value = { ...current, ...next };
      saveSetup(userId, value);
      return value;
    });
  }
  async function inspectFile(selected: File) {
    setError("");
    setBusy(true);
    try {
      const parsed = await upload<ParsedFile>("/api/import/parse", selected);
      setFile(parsed);
      update({ fileName: parsed.filename || selected.name });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "We couldn’t read that file. Try an Excel or CSV statement.",
      );
    } finally {
      setBusy(false);
    }
  }
  function skip() {
    update({ skipped: [...new Set([...setup.skipped, step])] });
    if (step < STEPS.length - 1) setStep(step + 1);
    else finish(true);
  }
  function finish(skipped = false) {
    const next = {
      ...setup,
      complete: true,
      skipped: skipped ? [...new Set([...setup.skipped, step])] : setup.skipped,
    };
    saveSetup(userId, next);
    setSetup(next);
    try {
      localStorage.removeItem("financiere.onboarding.pending");
    } catch {
      /* the wizard still closes; the account record remains untouched */
    }
    void qc.invalidateQueries({ queryKey: qk.accounts });
    navigate("/", { replace: true });
  }
  function next() {
    if (step === 1 && setup.banks.length === 0) {
      setError("Choose a bank, or skip this step for now.");
      return;
    }
    if (step === 1 && setup.banks.some((bank) => !setup.bankAccounts[bank]?.length)) {
      setError(
        "Choose at least one account type for each bank. Select Other if you’re unsure, or skip this step.",
      );
      return;
    }
    if (step === 2 && !file) {
      setError("Choose a statement to preview, or skip this step for now.");
      return;
    }
    update({ skipped: setup.skipped.filter((skippedStep) => skippedStep !== step) });
    if (step < STEPS.length - 1) setStep(step + 1);
    else finish();
  }

  const previewRows = file?.rows.slice(header, header + 4) ?? [];
  const progress = Math.round(((step + 1) / STEPS.length) * 100);

  return (
    <main className="onboarding-glow min-h-dvh overflow-hidden bg-background px-4 py-6 text-foreground sm:px-8 sm:py-8">
      <div className="relative z-10 mx-auto max-w-6xl">
        <header className="mb-8 flex items-center justify-between gap-4">
          <a href="/" className="text-lg font-semibold tracking-tight">
            Financiere
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              Your personal money companion
            </span>
          </a>
          <div className="flex items-center gap-3">
            <span className="rounded-full border border-border bg-card/80 px-3 py-1.5 text-sm text-muted-foreground">
              About 1–3 min{" "}
              <span className="sr-only">for setup; reviewing a long statement can take longer</span>
            </span>
            <button
              type="button"
              className="grid size-10 place-items-center rounded-full border border-border bg-card/80 text-foreground hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Switch to ${theme.resolved === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${theme.resolved === "dark" ? "light" : "dark"} mode`}
              onClick={() => theme.setChoice(theme.resolved === "dark" ? "light" : "dark")}
            >
              {theme.resolved === "dark" ? (
                <Sun aria-hidden="true" className="size-4" />
              ) : (
                <Moon aria-hidden="true" className="size-4" />
              )}
            </button>
          </div>
        </header>

        <div
          className="mb-6 flex items-center gap-4"
          role="group"
          aria-label={`Step ${step + 1} of ${STEPS.length}`}
        >
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Setup progress"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${progress}%` }}
            />
          </div>
          <span className="whitespace-nowrap text-sm text-muted-foreground">
            {step + 1} of {STEPS.length}
          </span>
        </div>

        <div className="grid items-stretch gap-5 lg:grid-cols-[1fr_0.92fr]">
          <section
            key={step}
            className="onboarding-enter flex min-h-[490px] flex-col rounded-2xl border border-border/80 bg-card/90 p-6 shadow-lg backdrop-blur sm:p-8"
            aria-labelledby="setup-heading"
          >
            {step === 0 ? (
              <>
                <span className="mb-5 inline-flex size-11 items-center justify-center rounded-full bg-primary-soft text-primary-text">
                  <Sparkles aria-hidden="true" />
                </span>
                <p className="text-sm font-medium text-primary-text">A calm start, at your pace</p>
                <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
                  Let’s make your money easier to understand, {firstName}.
                </h1>
                <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground">
                  We’ll help you bring your accounts together, make sense of your spending and choose what
                  you’d like to work toward. You’re in control—skip anything and come back later.
                </p>
                <div className="mt-7 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl bg-muted/70 p-4">
                    <Landmark className="mb-3 size-5 text-primary-text" aria-hidden="true" />
                    <p className="font-medium">Your accounts, together</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Start with a statement from a bank you choose.
                    </p>
                  </div>
                  <div className="rounded-xl bg-muted/70 p-4">
                    <Heart className="mb-3 size-5 text-primary-text" aria-hidden="true" />
                    <p className="font-medium">A plan that is yours</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Pick a goal—or leave it blank for now.
                    </p>
                  </div>
                </div>
                <p className="mt-auto pt-6 text-sm text-muted-foreground">
                  Your data stays in this self-hosted Financiere installation. Setup choices are saved in this
                  browser for this user; display mode follows your existing device-level appearance
                  preference.
                </p>
              </>
            ) : null}

            {step === 1 ? (
              <>
                <p className="text-sm font-medium text-primary-text">Step 2 · Accounts</p>
                <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
                  Which banks do you use?
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Choose one or more. We’ll use this list to help you match each statement. You can change it
                  later.
                </p>
                <fieldset className="mt-6 min-h-0 flex-1">
                  <legend className="mb-3 text-sm font-medium">Banks in India</legend>
                  <div className="grid max-h-64 gap-2 overflow-y-auto pr-2 sm:grid-cols-2">
                    {BANKS.map((bank) => {
                      const checked = setup.banks.includes(bank);
                      const mark = BANK_MARKS[bank] ?? {
                        mark: bank
                          .split(/\s+/)
                          .map((word) => word[0])
                          .join("")
                          .slice(0, 3),
                        color: "var(--brand)",
                        surface: "var(--primary-soft)",
                      };
                      return (
                        <div
                          key={bank}
                          className={cn(
                            "rounded-lg border px-3 py-2 text-sm transition-colors",
                            checked
                              ? "border-primary bg-primary-soft"
                              : "border-border hover:border-primary/50",
                          )}
                        >
                          <div className="flex min-h-10 items-center gap-3">
                            <input
                              type="checkbox"
                              className="size-5 accent-[var(--brand)]"
                              checked={checked}
                              aria-label={`Select ${bank}`}
                              onChange={() =>
                                update({
                                  banks: checked
                                    ? setup.banks.filter((b) => b !== bank)
                                    : [...setup.banks, bank],
                                  bankAccounts: checked
                                    ? Object.fromEntries(
                                        Object.entries(setup.bankAccounts).filter(([name]) => name !== bank),
                                      )
                                    : { ...setup.bankAccounts, [bank]: setup.bankAccounts[bank] ?? [] },
                                })
                              }
                            />
                            <span className="flex-1">{bank}</span>
                            <span
                              aria-hidden="true"
                              className="grid size-8 shrink-0 place-items-center rounded-md text-xs font-bold"
                              style={{ color: mark.color, backgroundColor: mark.surface }}
                            >
                              {mark.mark}
                            </span>
                          </div>
                          {checked ? (
                            <fieldset className="mt-2 border-t border-border/70 pt-2">
                              <legend className="sr-only">Account types at {bank}</legend>
                              <p className="mb-2 text-xs text-muted-foreground">
                                Account types — select all that apply
                              </p>
                              <div className="flex flex-wrap gap-x-4 gap-y-2">
                                {ACCOUNT_TYPES.map((type) => (
                                  <label
                                    key={type}
                                    className="inline-flex min-h-8 items-center gap-2 text-xs"
                                  >
                                    <input
                                      type="checkbox"
                                      className="size-4 accent-[var(--brand)]"
                                      checked={(setup.bankAccounts[bank] ?? []).includes(type)}
                                      onChange={() => {
                                        const selected = setup.bankAccounts[bank] ?? [];
                                        update({
                                          bankAccounts: {
                                            ...setup.bankAccounts,
                                            [bank]: selected.includes(type)
                                              ? selected.filter((item) => item !== type)
                                              : [...selected, type],
                                          },
                                        });
                                      }}
                                    />
                                    {type}
                                  </label>
                                ))}
                              </div>
                            </fieldset>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
                <p className="mt-4 flex gap-2 text-xs leading-relaxed text-muted-foreground">
                  <LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  These choices only help match statements. A bank may have several account types; no bank
                  connection or account is created. You’ll review each account and opening balance before
                  import.
                </p>
              </>
            ) : null}

            {step === 2 ? (
              <>
                <p className="text-sm font-medium text-primary-text">Step 3 · Statement</p>
                <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
                  Let’s look at a statement together.
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Choose an Excel or CSV file. We’ll read its columns and show a small preview here. Nothing
                  is imported or categorized until you review and confirm it.
                </p>
                <input
                  ref={inputRef}
                  className="sr-only"
                  type="file"
                  accept=".xls,.xlsx,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  aria-label="Choose bank statement"
                  onChange={(e) => {
                    const selected = e.currentTarget.files?.[0];
                    if (selected) void inspectFile(selected);
                    e.currentTarget.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={busy}
                  className="mt-6 flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input bg-muted/40 p-5 text-center transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {busy ? (
                    <span role="status">Reading your file…</span>
                  ) : (
                    <>
                      <Upload className="size-6 text-primary-text" aria-hidden="true" />
                      <span className="font-medium">
                        {file ? "Choose a different file" : "Choose a statement"}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        Excel .xls / .xlsx or CSV · up to 25 MB
                      </span>
                    </>
                  )}
                </button>
                {error ? (
                  <p role="alert" className="mt-3 text-sm text-danger">
                    {error}
                  </p>
                ) : null}
                {file ? (
                  <div className="mt-4 rounded-xl border border-border p-4">
                    <div className="flex items-center gap-3">
                      <FileSpreadsheet className="size-5 text-primary-text" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{file.filename}</p>
                        <p className="text-sm text-muted-foreground">
                          {file.rows.length} rows read
                          {file.truncated ? " · preview limited to the first 20,000 rows" : ""}
                        </p>
                      </div>
                    </div>
                    <p className="mt-3 text-xs text-muted-foreground">
                      Preview only. No transactions have been saved. Bank identification and category
                      suggestions must be checked in Import.
                    </p>
                  </div>
                ) : null}
                <p className="mt-auto pt-5 text-xs text-muted-foreground">
                  The file is processed by this local Financiere server; it is not sent to an AI model as part
                  of this preview.
                </p>
              </>
            ) : null}

            {step === 3 ? (
              <>
                <p className="text-sm font-medium text-primary-text">Step 4 · Your money picture</p>
                <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
                  What would you like to keep track of?
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Choose the areas that matter to you. You can change these later; nothing is created or
                  hidden based on this choice.
                </p>
                <fieldset className="mt-6 grid gap-3 sm:grid-cols-2">
                  <legend className="sr-only">Areas to track</legend>
                  {TRACK_AREAS.map(([value, label]) => (
                    <label
                      key={value}
                      className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-4 py-3 text-sm hover:border-primary/60"
                    >
                      <input
                        type="checkbox"
                        className="size-5 accent-[var(--brand)]"
                        checked={setup.trackedAreas.includes(value)}
                        onChange={() =>
                          update({
                            trackedAreas: setup.trackedAreas.includes(value)
                              ? setup.trackedAreas.filter((item) => item !== value)
                              : [...setup.trackedAreas, value],
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <p className="mt-auto pt-5 text-xs text-muted-foreground">
                  This personalises what you see first—it does not change your accounts or financial records.
                </p>
              </>
            ) : null}

            {step === 4 ? (
              <>
                <p className="text-sm font-medium text-primary-text">Step 5 · Your preferences</p>
                <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
                  What would you like your money to help you do?
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Choose a goal for the next six months if one comes to mind. This is optional, and it’s fine
                  if you’re still figuring it out.
                </p>
                <label className="mt-6 block text-sm font-medium" htmlFor="goal">
                  A goal you’d like to work toward
                </label>
                <select
                  id="goal"
                  className="mt-2 min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  value={setup.goal}
                  onChange={(e) => update({ goal: e.target.value })}
                >
                  <option value="">I’ll decide later</option>
                  <option value="emergency">Build an emergency fund</option>
                  <option value="debt">Pay down debt</option>
                  <option value="home">Save for a home</option>
                  <option value="travel">Plan a trip</option>
                  <option value="invest">Grow long-term savings</option>
                  <option value="custom">Another goal</option>
                </select>
                {setup.goal === "custom" ? (
                  <label className="mt-3 block">
                    <span className="text-sm font-medium">Your goal</span>
                    <input
                      className="mt-2 min-h-11 w-full rounded-lg border border-input bg-background px-3"
                      maxLength={100}
                      placeholder="Write a few words"
                      value={setup.customGoal ?? ""}
                      onChange={(e) => update({ customGoal: e.target.value })}
                    />
                  </label>
                ) : null}
                <fieldset className="mt-5">
                  <legend className="text-sm font-medium">
                    How would you like your money updates to sound?
                  </legend>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    {[
                      ["gentle", "Gentle and encouraging"],
                      ["balanced", "Balanced and clear"],
                      ["direct", "Direct and numbers-first"],
                    ].map(([value, label]) => (
                      <label
                        key={value}
                        className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm"
                      >
                        <input
                          type="radio"
                          name="tone"
                          value={value}
                          checked={setup.style === value}
                          onChange={() => update({ style: value })}
                          className="size-4 accent-[var(--brand)]"
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="mt-5 rounded-xl bg-muted/60 p-4">
                  <p className="text-sm font-medium">Your display</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Choose light or dark mode with the button at the top-right. You can also pick a colour
                    theme later in Settings → Appearance.
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    This display choice is saved on this device, just like the rest of your appearance
                    settings.
                  </p>
                </div>
                <label className="mt-4 flex min-h-11 items-center gap-3 rounded-xl border border-border px-4 py-3 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--brand)]"
                    checked={simpleMode.simple}
                    onChange={(event) => simpleMode.setSimple(event.target.checked)}
                  />
                  Keep the product simple and show advanced sections only when I need them
                </label>
                <p className="mt-auto pt-5 text-xs leading-relaxed text-muted-foreground">
                  This only sets a communication preference. Financiere does not infer a psychological profile
                  from your answers or transactions. You can change or clear it later.
                </p>
              </>
            ) : null}

            {step === 5 ? (
              <div className="my-auto text-center">
                <span className="mx-auto grid size-20 place-items-center rounded-full bg-success-soft text-success">
                  <Check className="size-10 onboarding-check" strokeWidth={2.5} aria-hidden="true" />
                </span>
                <p className="mt-7 text-sm font-medium text-primary-text">A thoughtful first step</p>
                <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
                  You’re ready to begin, {firstName}.
                </h1>
                <p className="mx-auto mt-4 max-w-md leading-relaxed text-muted-foreground">
                  Your financial picture will become clearer as you add verified account data. We’ll keep
                  empty areas quiet until there’s enough information to make them useful.
                </p>
                <div className="mx-auto mt-7 max-w-sm space-y-3 rounded-xl bg-muted/60 p-4 text-left text-sm">
                  <p className="flex items-center gap-2">
                    <Check className="size-4 text-success" aria-hidden="true" /> Your setup choices are saved
                    in this browser
                  </p>
                  <p className="flex items-center gap-2">
                    <Check className="size-4 text-success" aria-hidden="true" />{" "}
                    {setup.banks.length
                      ? `${setup.banks.length} bank${setup.banks.length === 1 ? "" : "s"} selected`
                      : "Bank choices can be added later"}
                  </p>
                  <p className="flex items-center gap-2">
                    <Check className="size-4 text-success" aria-hidden="true" />{" "}
                    {file
                      ? "Statement preview checked; not imported"
                      : "You can import a statement whenever you’re ready"}
                  </p>
                </div>
              </div>
            ) : null}

            {error && step !== 2 ? (
              <p role="alert" className="mt-4 text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="mt-7 flex items-center justify-between border-t border-border pt-5">
              <Button
                type="button"
                variant="ghost"
                disabled={step === 0}
                onClick={() => {
                  setError("");
                  setStep((s) => Math.max(0, s - 1));
                }}
              >
                <ArrowLeft aria-hidden="true" />
                Back
              </Button>
              {step < 5 ? (
                <button
                  type="button"
                  onClick={skip}
                  className="px-3 py-2 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  Skip this step
                </button>
              ) : (
                <span />
              )}
              <Button type="button" variant="primary" onClick={step === 5 ? () => void finish() : next}>
                {step === 5 ? "Open my dashboard" : "Next"}
                {step === 5 ? <Check aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
              </Button>
            </div>
          </section>

          <aside
            className="flex flex-col rounded-2xl border border-border/80 bg-card/70 p-5 backdrop-blur sm:p-7"
            aria-label="A preview of Financiere"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">A preview of your money home</span>
              <span className="rounded-full bg-primary-soft px-2.5 py-1 text-xs text-primary-text">
                Example
              </span>
            </div>
            <div className="mt-5 flex-1 rounded-xl border border-border bg-background p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Good morning, {firstName}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Your money, in one clear view</p>
                </div>
                <span className="grid size-9 place-items-center rounded-full bg-primary-soft text-primary-text">
                  <Landmark className="size-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-6 border-b border-border pb-4">
                <p className="text-xs text-muted-foreground">Accounts ready to review</p>
                <p className="mt-1 text-xl font-semibold">
                  {setup.banks.length
                    ? `${setup.banks.length} bank${setup.banks.length === 1 ? "" : "s"} selected`
                    : "Your accounts"}
                </p>
              </div>
              <div className="mt-4 space-y-3">
                {["Income", "Everyday spending", "Your next goal"].map((label, i) => (
                  <div key={label} className="flex items-center gap-3">
                    <span
                      className={cn(
                        "grid size-8 place-items-center rounded-full",
                        i === 2 ? "bg-primary-soft text-primary-text" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {i === 2 ? (
                        <Heart className="size-4" aria-hidden="true" />
                      ) : (
                        <span className="text-xs">{i === 0 ? "+" : "−"}</span>
                      )}
                    </span>
                    <span className="flex-1 text-sm">{label}</span>
                    <span className="text-xs text-muted-foreground">
                      {i === 2 && setup.goal ? "Chosen" : "Waiting for your data"}
                    </span>
                  </div>
                ))}
              </div>
              {file ? (
                <div className="mt-5 overflow-hidden rounded-lg border border-border">
                  <p className="border-b border-border px-3 py-2 text-xs font-medium">
                    Statement preview · {file.rows.length} rows
                  </p>
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-left text-xs">
                      <tbody>
                        {previewRows.map((row, ri) => (
                          <tr key={ri} className="border-b border-border last:border-0">
                            {row.slice(0, 4).map((cell, ci) => (
                              <td key={ci} className="max-w-28 truncate px-2 py-2">
                                {String(cell ?? "")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="mt-5 grid h-28 place-items-center rounded-lg border border-dashed border-border text-center text-sm text-muted-foreground">
                  Your preview will appear here
                  <br />
                  as you set things up.
                </div>
              )}
            </div>
            <blockquote className="mt-5 border-l-2 border-primary pl-4">
              <p className="text-sm leading-relaxed">“{quote.text}”</p>
              <footer className="mt-2 text-xs text-muted-foreground">
                <a
                  href={quote.href}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  {quote.by} · source
                </a>
              </footer>
            </blockquote>
          </aside>
        </div>

        <p className="mx-auto mt-5 max-w-4xl text-center text-xs text-muted-foreground">
          You can pause, leave, or return to Setup later. Bank statements are sensitive: check the account,
          date range and opening balance before confirming an import.
        </p>
      </div>
    </main>
  );
}
