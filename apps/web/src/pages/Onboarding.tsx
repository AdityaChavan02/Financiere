import {
  addDays,
  DEFAULT_CURRENCY,
  DETAIL_FIELDS,
  formatMoney,
  type ImportRow,
  type KnownAccount,
  money,
} from "@financer/core";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Heart,
  Landmark,
  LockKeyhole,
  Moon,
  Sparkles,
  Sun,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { BankLogo } from "@/components/BankLogo";
import { MAX_FILE_MB, StatementStep } from "@/components/StatementStep";
import { Button } from "@/components/ui/button";
import { ApiError, api, uploadMany } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { invalidateMoney, qk, useAccounts, useMe } from "@/lib/queries";
import { useSimpleMode } from "@/lib/simple-mode";
import {
  type AccountPlan,
  buildEntry,
  importable,
  type IntakeResult,
  planAccounts,
  type StatementEntry,
  viewOf,
} from "@/lib/statement-set";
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
const STEPS = ["Your starting point", "Your banks", "Your statements", "About you", "You’re ready"];
const ACCOUNT_TYPES = ["Savings", "Current", "Loan", "Demat", "Fixed deposit", "Credit card", "Other"];
const TRACK_AREAS = [
  ["spending", "Everyday spending and budgets"],
  ["goals", "Savings goals"],
  ["holdings", "Investments and holdings"],
  ["property", "Property and vehicles"],
  ["loans", "Loans and other balances"],
  ["policies", "Insurance and policies"],
] as const;
const QUOTES = [
  {
    text: "Our favorite holding period is forever.",
    by: "Warren Buffett · Berkshire Hathaway 1988 letter",
    href: "https://www.berkshirehathaway.com/letters/1988.html",
    evidence:
      "Berkshire reported 19.9% annual compounded per-share market gains from 1965–2024, versus 10.4% for the S&P 500 with dividends.",
    evidenceHref: "https://www.sec.gov/Archives/edgar/data/1067983/000119312525054885/d810841dars.pdf",
    evidenceLabel: "Berkshire 2024 annual report · performance table",
  },
  {
    text: "Invest in what you know.",
    by: "Peter Lynch · Fidelity Magellan manager",
    href: "https://www.fidelity.com/learning-center/trading-investing/fundamental-etfs",
    evidence:
      "Wharton reports Magellan averaged 29.2% a year while Lynch managed it from 1977–1990. This historic result is not a forecast or typical investor return.",
    evidenceHref:
      "https://magazine.wharton.upenn.edu/issues/anniversary-issue/stock-superstar-who-beat-the-street-peter-s-lynch-wg68/",
    evidenceLabel: "Wharton · Magellan history and performance",
  },
  {
    text: "Stay the course.",
    by: "John C. Bogle · Vanguard founder",
    href: "https://fund-docs.vanguard.com/AU-Vanguard_Index_Chart_Brochure.pdf",
    evidence:
      "Bogle’s reminder is about sticking with a considered plan—not a promise that markets always rise or a substitute for a personal plan.",
    evidenceHref:
      "https://investor.vanguard.com/investor-resources-education/article/inflation-what-to-know-and-what-to-do",
    evidenceLabel: "Vanguard · long-term investing principles",
  },
  {
    text: "You can’t predict. You can prepare.",
    by: "Howard Marks · Oaktree memo, 2001",
    href: "https://www.oaktreecapital.com/insights/memo/you-can%27t-predict.-you-can-prepare",
    evidence:
      "Marks’ memo focuses on preparation and risk awareness; it does not present an audited personal-compounding figure, so we don’t imply one.",
    evidenceHref: "https://www.oaktreecapital.com/insights/memo/you-can%27t-predict.-you-can-prepare",
    evidenceLabel: "Oaktree · original memo",
  },
];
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

const ACCOUNT_KIND: Record<string, { kind: string; subtype: string }> = {
  Savings: { kind: "bank", subtype: "savings" },
  Current: { kind: "bank", subtype: "checking" },
  Loan: { kind: "loan", subtype: "personal" },
  Demat: { kind: "investment", subtype: "brokerage" },
  "Fixed deposit": { kind: "investment", subtype: "fd" },
  "Credit card": { kind: "credit_card", subtype: "" },
  Other: { kind: "other", subtype: "" },
};

/** The label the setup uses for an account that already exists (its kind and subtype), or "" when it has none. */
function typeLabel(kind: string, subtype: string): string {
  for (const [label, facts] of Object.entries(ACCOUNT_KIND))
    if (facts.kind === kind && facts.subtype === (subtype ?? "")) return label;
  return kind === "bank" ? "Savings" : "";
}
/** Two files that hold the same statement, whatever they are called: same rows, same days, same money in and out. */
function sameStatement(e: StatementEntry): string {
  const rows = e.base.chronological;
  const total = rows.reduce((n, r) => n + r.amountMinor, 0n);
  return [rows.length, rows[0]?.date ?? "", rows[rows.length - 1]?.date ?? "", total].join("|");
}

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
  const accounts = useAccounts();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const theme = useTheme();
  const simpleMode = useSimpleMode();
  const userId = me.data?.user.id ?? "new-user";
  const [setup, setSetup] = useState<SetupState>(() => readSetup(userId));
  const [step, setStep] = useState(() => Math.min(readSetup(userId).skipped[0] ?? 0, STEPS.length - 1));
  // the statements the person added, however many; each is read, checked and grouped into accounts on this screen
  const [entries, setEntries] = useState<StatementEntry[]>([]);
  const [rejected, setRejected] = useState<{ filename: string; error: string }[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<Record<string, string>>({});
  const written = useRef(new Set<string>());
  const entriesRef = useRef<StatementEntry[]>([]);
  entriesRef.current = entries;
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [intro, setIntro] = useState(() => {
    try {
      return localStorage.getItem("financiere.onboarding.intro-seen") !== "1";
    } catch {
      return false;
    }
  });
  const [quoteOffset] = useState(() => Math.floor(Math.random() * QUOTES.length));
  const currency = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const firstName = me.data?.user.name.trim().split(/\s+/)[0] ?? "there";
  const quote = QUOTES[(step + quoteOffset) % QUOTES.length] ?? QUOTES[0]!;

  const views = useMemo(() => entries.map((e) => viewOf(e, currency)), [entries, currency]);
  const existing = useMemo(() => (accounts.data ?? []).filter((a) => !a.archived), [accounts.data]);
  const known = useMemo<KnownAccount[]>(
    () =>
      existing.map((a) => ({
        id: a.id,
        name: a.name,
        institution: a.institution,
        accountType: typeLabel(a.kind, a.subtype),
        last4: a.last4 || null,
      })),
    [existing],
  );
  const plans = useMemo(() => planAccounts(views, known, currency), [views, known, currency]);
  const nameOf = (p: AccountPlan) =>
    names[p.key] ??
    (`${p.bank} ${p.accountType}${p.ending ? ` ••${p.ending}` : ""}`.trim() || "My account");
  const targetOf = (p: AccountPlan) => targets[p.key] ?? p.existingAccountId ?? "";
  const importableViews = views.filter(importable);

  function update(next: Partial<SetupState>) {
    setSetup((current) => {
      const value = { ...current, ...next };
      saveSetup(userId, value);
      return value;
    });
  }
  function endIntro() {
    setIntro(false);
    try {
      localStorage.setItem("financiere.onboarding.intro-seen", "1");
    } catch {
      /* the intro simply shows again next time */
    }
  }
  async function addFiles(files: File[]) {
    setError("");
    setBusy(true);
    const bad: { filename: string; error: string }[] = [];
    const fresh: StatementEntry[] = [];
    const usable = files.filter((f) => {
      if (f.size > MAX_FILE_MB * 1024 * 1024) bad.push({ filename: f.name, error: `Larger than ${MAX_FILE_MB} MB` });
      else if (f.size === 0) bad.push({ filename: f.name, error: "The file is empty" });
      else return true;
      return false;
    });
    try {
      // a few at a time, so a long list shows its progress and one slow file does not hold up the rest
      for (let i = 0; i < usable.length; i += 5) {
        const batch = usable.slice(i, i + 5);
        setProgress(`Reading ${Math.min(i + batch.length, usable.length)} of ${usable.length}…`);
        const res = await uploadMany<{ files: IntakeResult[] }>("/api/import/intake?table=1", batch);
        for (const r of res.files) {
          const built = buildEntry(r, currency);
          if ("error" in built) bad.push({ filename: built.filename, error: built.error });
          else {
            // a statement that does not say its kind takes the one the person chose for that bank in step 2, when it was just one
            const chosen = setup.bankAccounts[built.entry.bank];
            if (!built.entry.accountType && chosen?.length === 1) built.entry.accountType = chosen[0] as string;
            fresh.push(built.entry);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn’t read those files. Please try again.");
    }
    // the same statement chosen twice (same name, same rows, same dates) is kept once
    const seen = new Set(entriesRef.current.map((e) => sameStatement(e)));
    const kept: StatementEntry[] = [];
    for (const e of fresh) {
      const k = sameStatement(e);
      if (seen.has(k)) bad.push({ filename: e.filename, error: "Already added" });
      else {
        seen.add(k);
        kept.push(e);
      }
    }
    setEntries((current) => [...current, ...kept]);
    setRejected((r) => [...r, ...bad]);
    setProgress("");
    setBusy(false);
  }
  const patchEntry = (id: string, patch: (e: StatementEntry) => StatementEntry) =>
    setEntries((list) => list.map((e) => (e.id === id ? patch(e) : e)));

  function skip() {
    if (step === 2) {
      setEntries([]);
      setRejected([]);
    }
    update({ skipped: [...new Set([...setup.skipped, step])] });
    if (step < STEPS.length - 1) setStep(step + 1);
    else finish(true);
  }

  async function ensureAccount(p: AccountPlan): Promise<string> {
    const chosen = targetOf(p) || created[p.key];
    if (chosen) return chosen;
    if (!p.bank || !p.accountType) throw new Error("Choose the bank and account type for each new account.");
    const name = nameOf(p).trim();
    if (!name) throw new Error("Enter a name for each new account.");
    const ordered = p.views.filter(importable).sort((a, b) => ((a.periodFrom ?? "") < (b.periodFrom ?? "") ? -1 : 1));
    const first = ordered[0];
    const firstDate = first?.periodFrom;
    if (!first || !firstDate) throw new Error("No transaction rows were found in these statements.");
    // the opening balance is worked out from the earliest statement's own balance column; a file without one starts at zero
    const rec = first.analysis.reconciliation;
    const facts = ACCOUNT_KIND[p.accountType] ?? { kind: "bank", subtype: "" };
    const made = await api<{ account: { id: string } }>("/api/accounts", {
      method: "POST",
      body: {
        name,
        kind: facts.kind,
        subtype: facts.subtype,
        currency,
        institution: p.bank,
        openingBalanceMinor: (rec.status === "verified" ? rec.openingMinor : 0n).toString(),
        openingDate: rec.status === "verified" ? rec.openingDate : addDays(firstDate, -1),
        details: {},
        excludeFromReports: false,
        visibility: "household",
      },
    });
    setCreated((c) => ({ ...c, [p.key]: made.account.id }));
    return made.account.id;
  }

  async function importStatements() {
    let imported = 0;
    let skippedRows = 0;
    const labels: string[] = [];
    for (const p of plans) {
      const todo = p.views.filter((v) => importable(v) && !written.current.has(v.entry.id));
      if (todo.length === 0) continue;
      const accountId = await ensureAccount(p);
      labels.push(accounts.data?.find((a) => a.id === accountId)?.name ?? nameOf(p));
      for (const v of todo.sort((a, b) => ((a.periodFrom ?? "") < (b.periodFrom ?? "") ? -1 : 1))) {
        try {
          const res = await api<{ imported: number; skipped: number }>("/api/import/commit", {
            method: "POST",
            body: {
              accountId,
              filename: v.entry.filename,
              rows: v.rows.map((row: ImportRow) => ({
                line: row.line,
                date: row.date,
                description: row.description,
                reference: row.reference,
                amountMinor: row.amountMinor.toString(),
                balanceMinor: row.balanceMinor === null ? null : row.balanceMinor.toString(),
              })),
              details: Object.fromEntries(
                Object.entries(v.entry.details).filter(([k, val]) => (DETAIL_FIELDS as readonly string[]).includes(k) && val),
              ),
            },
          });
          written.current.add(v.entry.id);
          imported += res.imported;
          skippedRows += res.skipped;
        } catch (err) {
          const why = err instanceof Error ? err.message : "it could not be saved";
          throw new Error(`${v.entry.filename}: ${why}`);
        }
      }
    }
    if (imported + skippedRows > 0) {
      await invalidateMoney(qc);
      localStorage.setItem(
        `financiere.onboarding.import-result.${userId}`,
        JSON.stringify({
          imported,
          skipped: skippedRows,
          accountName: labels.length === 1 ? labels[0] : `${labels.length} accounts`,
        }),
      );
    }
  }

  async function finish(skipped = false) {
    const next = {
      ...setup,
      complete: true,
      skipped: skipped ? [...new Set([...setup.skipped, step])] : setup.skipped,
    };
    saveSetup(userId, next);
    setError("");
    setBusy(true);
    try {
      await api("/api/user-preferences", {
        method: "PATCH",
        body: {
          assistantTone: next.style,
          setup: {
            banks: next.banks,
            bankAccounts: next.bankAccounts,
            trackedAreas: next.trackedAreas,
            goal: next.goal === "custom" ? (next.customGoal ?? "") : next.goal,
            tone: next.style,
          },
        },
      });
      await importStatements();
      setSetup(next);
      void qc.invalidateQueries({ queryKey: ["user-preferences"] });
    } catch (err) {
      const fieldError =
        err instanceof ApiError
          ? err.details.map((detail) => `${detail.path || "field"}: ${detail.message}`).join("; ")
          : "";
      setError(
        fieldError ||
          (err instanceof Error ? err.message : "We couldn’t save your setup yet. Please try again."),
      );
      setBusy(false);
      return;
    }
    setBusy(false);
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
    if (step === 2 && views.filter((v) => !v.entry.left).length === 0) {
      setError("Add at least one statement, or skip this step for now.");
      return;
    }
    if (step === 2 && views.some((v) => !v.entry.left && v.state === "needs-look")) {
      setError("Some rows need a look. Settle them, or remove that statement, and then continue.");
      return;
    }
    update({ skipped: setup.skipped.filter((skippedStep) => skippedStep !== step) });
    setError("");
    if (step < STEPS.length - 1) setStep(step + 1);
    else finish();
  }

  const progressPct = Math.round(((step + 1) / STEPS.length) * 100);
  const summarySource = plans.find((p) => p.importableCount > 0);
  const previewTx = (summarySource?.views.find(importable)?.rows ?? []).slice(0, 5);

  return (
    <main className="onboarding-glow min-h-dvh bg-background px-3 py-3 text-foreground sm:px-6 sm:py-4 lg:h-dvh lg:min-h-0 lg:overflow-hidden">
      <div className="onboarding-layout relative z-10 mx-auto flex min-h-[calc(100dvh-1.5rem)] max-w-[90rem] flex-col lg:h-full lg:min-h-0">
        {intro ? <LaunchIntro onDone={endIntro} /> : null}
        <header className="mb-3 flex items-center justify-between gap-3 sm:mb-4">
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
          className="mb-3 flex shrink-0 items-center gap-4 sm:mb-4"
          role="group"
          aria-label={`Step ${step + 1} of ${STEPS.length}`}
        >
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Setup progress"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="whitespace-nowrap text-sm text-muted-foreground">
            {step + 1} of {STEPS.length}
          </span>
        </div>

        <div className="onboarding-panels grid min-h-0 flex-1 items-stretch gap-4 lg:grid-cols-[minmax(0,55fr)_minmax(520px,45fr)] lg:grid-rows-[minmax(0,1fr)] xl:gap-5">
          <section
            key={step}
            className="onboarding-enter flex min-h-0 flex-col rounded-2xl border border-border/80 bg-card/90 p-4 shadow-lg backdrop-blur sm:p-6 lg:h-full lg:overflow-y-auto"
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
                  <div className="grid max-h-64 items-start gap-2 overflow-y-auto pr-2 sm:grid-cols-2">
                    {BANKS.map((bank) => {
                      const checked = setup.banks.includes(bank);
                      return (
                        <div
                          key={bank}
                          className={cn(
                            "self-start rounded-lg border px-3 py-2 text-sm transition-colors",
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
                            <BankLogo name={bank} />
                            <span className="flex-1">{bank}</span>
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
                  connection or account is created. You’ll review each account before import.
                </p>
              </>
            ) : null}

            {step === 2 ? (
              <>
                <StatementStep
                  views={views.filter((v) => !v.entry.left)}
                  plans={plans}
                  rejected={rejected}
                  busy={busy}
                  progress={progress}
                  currency={currency}
                  banks={setup.banks.length ? setup.banks : BANKS}
                  types={ACCOUNT_TYPES}
                  existing={existing}
                  names={Object.fromEntries(plans.map((p) => [p.key, nameOf(p)]))}
                  targets={Object.fromEntries(plans.map((p) => [p.key, targetOf(p)]))}
                  onAdd={(files) => void addFiles(files)}
                  onLeave={(id, left) => patchEntry(id, (e) => ({ ...e, left }))}
                  onFix={(id, fix) =>
                    patchEntry(id, (e) => ({ ...e, fixes: [...e.fixes.filter((x) => x.line !== fix.line), fix] }))
                  }
                  onIdentify={(ids, bank, accountType) =>
                    setEntries((list) => list.map((e) => (ids.includes(e.id) ? { ...e, bank, accountType } : e)))
                  }
                  onName={(key, name) => setNames((s) => ({ ...s, [key]: name }))}
                  onTarget={(key, id) => setTargets((s) => ({ ...s, [key]: id }))}
                  onDismiss={(filename) => setRejected((r) => r.filter((x) => x.filename !== filename))}
                />
                <p className="mt-auto pt-5 text-xs text-muted-foreground">
                  Your files are read by this local Financiere server and are not sent to an AI model. Account
                  numbers, customer IDs and other details the bank prints are stored encrypted and shown masked.
                </p>
              </>
            ) : null}

            {step === 3 ? (
              <>
                <p className="text-sm font-medium text-primary-text">Step 4 · About you</p>
                <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
                  What matters to you?
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  Everything here is optional and can be changed later. Nothing is created or hidden based on your
                  answers.
                </p>
                <fieldset className="mt-5 grid gap-2 sm:grid-cols-2">
                  <legend className="mb-2 text-sm font-medium">Areas to track</legend>
                  {TRACK_AREAS.map(([value, label]) => (
                    <label
                      key={value}
                      className="flex min-h-11 items-center gap-3 rounded-xl border border-border px-4 py-2 text-sm hover:border-primary/60"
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
                <label className="mt-5 block text-sm font-medium" htmlFor="goal">
                  A goal for the next six months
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
                  <legend className="text-sm font-medium">How would you like your money updates to sound?</legend>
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
                <label className="mt-4 flex min-h-11 items-center gap-3 rounded-xl border border-border px-4 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--brand)]"
                    checked={simpleMode.simple}
                    onChange={(event) => simpleMode.setSimple(event.target.checked)}
                  />
                  Keep the product simple and show advanced sections only when I need them
                </label>
                <p className="mt-auto pt-5 text-xs leading-relaxed text-muted-foreground">
                  This only sets a communication preference. Financiere does not infer a psychological profile from
                  your answers or transactions. Light or dark mode is the button at the top right; colour themes are
                  in Settings → Appearance.
                </p>
              </>
            ) : null}

            {step === 4 ? (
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
                    to your private profile
                  </p>
                  <p className="flex items-center gap-2">
                    <Check className="size-4 text-success" aria-hidden="true" />{" "}
                    {setup.banks.length
                      ? `${setup.banks.length} bank${setup.banks.length === 1 ? "" : "s"} selected`
                      : "Bank choices can be added later"}
                  </p>
                  <p className="flex items-center gap-2">
                    <Check className="size-4 text-success" aria-hidden="true" />{" "}
                    {importableViews.length > 0
                      ? `${importableViews.length} statement${importableViews.length === 1 ? "" : "s"} in ${plans.filter((p) => p.importableCount > 0).length} account${plans.filter((p) => p.importableCount > 0).length === 1 ? "" : "s"} will be imported when you press the button below`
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
              {step < STEPS.length - 1 ? (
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
              <Button
                type="button"
                variant="primary"
                disabled={busy || (step === STEPS.length - 1 && importableViews.length > 0 && accounts.isPending)}
                onClick={step === STEPS.length - 1 ? () => void finish() : next}
              >
                {busy
                  ? importableViews.length > 0
                    ? "Creating accounts & importing…"
                    : "Saving your setup…"
                  : step === STEPS.length - 1
                    ? importableViews.length > 0
                      ? "Import & open dashboard"
                      : "Open my dashboard"
                    : "Next"}
                {step === STEPS.length - 1 ? <Check aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
              </Button>
            </div>
          </section>

          <aside
            className="flex min-h-0 flex-col rounded-2xl border border-border/80 bg-card/70 p-4 backdrop-blur sm:p-5 lg:h-full lg:overflow-y-auto"
            aria-label="A preview of your setup"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Your profile taking shape</span>
              <span className="rounded-full bg-primary-soft px-2.5 py-1 text-xs text-primary-text">
                Setup preview
              </span>
            </div>
            <div className="mt-5 flex-1 rounded-xl border border-border bg-background p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">{firstName}’s Financiere profile</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {entries.length ? "Your statements are ready for review" : "Your choices appear here as you make them"}
                  </p>
                </div>
                <span className="grid size-9 place-items-center rounded-full bg-primary-soft text-primary-text">
                  <Landmark className="size-4" aria-hidden="true" />
                </span>
              </div>
              <div className="mt-6 border-b border-border pb-4">
                <p className="text-xs text-muted-foreground">Banks and account types</p>
                {setup.banks.length ? (
                  <div className="mt-2 space-y-1.5">
                    {setup.banks.map((bank) => (
                      <p key={bank} className="text-sm font-medium">
                        {bank}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {setup.bankAccounts[bank]?.length
                            ? setup.bankAccounts[bank].join(", ")
                            : "Account type not chosen"}
                        </span>
                      </p>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-sm font-medium">No banks selected yet</p>
                )}
              </div>
              <div className="mt-4 space-y-3 border-b border-border pb-4">
                <div className="flex items-start gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                    <span className="text-xs">◎</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted-foreground">What you’ll track</p>
                    <p className="mt-1 text-sm">
                      {setup.trackedAreas.length
                        ? TRACK_AREAS.filter(([value]) => setup.trackedAreas.includes(value))
                            .map(([, label]) => label.replace(" and budgets", ""))
                            .join(" · ")
                        : "Choose the areas that matter to you"}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-primary-text">
                    <Heart className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted-foreground">Your next goal</p>
                    <p className="mt-1 text-sm">
                      {setup.goal === "custom"
                        ? setup.customGoal || "Another goal"
                        : ({
                            emergency: "Build an emergency fund",
                            debt: "Pay down debt",
                            home: "Save for a home",
                            travel: "Plan a trip",
                            invest: "Grow long-term savings",
                          }[setup.goal] ?? "Decide later")}
                    </p>
                  </div>
                </div>
                <p className="pl-11 text-xs text-muted-foreground">
                  Updates: {setup.style === "gentle" ? "Gentle and encouraging" : setup.style === "direct" ? "Direct and numbers-first" : "Balanced and clear"}
                </p>
              </div>
              {plans.filter((p) => p.importableCount > 0).length ? (
                <div className="mt-5 space-y-3" data-testid="preview-accounts">
                  {plans
                    .filter((p) => p.importableCount > 0)
                    .map((p) => (
                      <div key={p.key} className="rounded-lg border border-border p-3">
                        <p className="text-sm font-medium">
                          {nameOf(p)}
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            {p.transactions} transactions
                            {p.periodFrom && p.periodTo ? ` · ${dateLabel(p.periodFrom)} to ${dateLabel(p.periodTo)}` : ""}
                          </span>
                        </p>
                        {p.openingMinor !== null && p.closingMinor !== null ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatMoney(money(p.openingMinor, currency))} → {formatMoney(money(p.closingMinor, currency))}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  <div className="overflow-hidden rounded-lg border border-border">
                    <p className="border-b border-border px-3 py-2 text-xs font-medium">
                      First transactions of {summarySource ? nameOf(summarySource) : "your account"}
                    </p>
                    <table className="w-full text-left text-xs">
                      <tbody>
                        {previewTx.map((t, i) => (
                          <tr key={i} className="border-b border-border last:border-0">
                            <td className="whitespace-nowrap px-2 py-2">{dateLabel(t.date)}</td>
                            <td className="max-w-48 truncate px-2 py-2">{t.description}</td>
                            <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">
                              {formatMoney(money(t.amountMinor, currency))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="mt-4 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                  No statement added yet. Your profile can be created now, and you can import an account later.
                </div>
              )}
            </div>
            <blockquote className="mt-4 border-l-2 border-primary pl-4">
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
            <div className="mt-3 rounded-xl bg-primary-soft/60 p-3">
              <p className="text-xs font-medium text-primary-text">Historical evidence, not a promise</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{quote.evidence}</p>
              <a
                href={quote.evidenceHref}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex text-xs font-medium text-primary-text underline underline-offset-2"
              >
                {quote.evidenceLabel}
              </a>
            </div>
          </aside>
        </div>

        <p className="mx-auto mt-2 max-w-4xl shrink-0 text-center text-xs text-muted-foreground">
          You can pause, leave, or return to Setup later. Bank statements are sensitive: check the account,
          date range and opening balance (worked out for you) before confirming an import.
        </p>
      </div>
    </main>
  );
}

/** A short welcome shown once. It can be skipped, and it does not move for people who ask for less motion. */
function LaunchIntro({ onDone }: { onDone: () => void }) {
  const [out, setOut] = useState(false);
  useEffect(() => {
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const hold = setTimeout(() => setOut(true), calm ? 600 : 2200);
    const gone = setTimeout(onDone, calm ? 700 : 2900);
    return () => {
      clearTimeout(hold);
      clearTimeout(gone);
    };
  }, [onDone]);
  return (
    <div
      role="dialog"
      aria-label="Welcome to Financiere"
      className={cn(
        "fixed inset-0 z-50 grid place-items-center bg-background transition-opacity duration-700 motion-reduce:transition-none",
        out ? "opacity-0" : "opacity-100",
      )}
    >
      <div className="text-center">
        <p className="text-4xl font-semibold tracking-tight">Financiere</p>
        <p className="mt-2 text-sm text-muted-foreground">Your money, made clear.</p>
      </div>
      <button
        type="button"
        onClick={onDone}
        className="absolute bottom-8 right-8 rounded-md px-3 py-2 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Skip
      </button>
    </div>
  );
}
