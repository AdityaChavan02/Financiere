import { type ChosenFix, formatMoney, money } from "@financer/core";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, ShieldQuestion, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { BankLogo } from "@/components/BankLogo";
import { RowIssuesPanel } from "@/components/RowIssues";
import { dateLabel } from "@/lib/money";
import type { AccountPlan, FileState, StatementView } from "@/lib/statement-set";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
/** Above this many files the person is told it will take a little while. Nothing is ever refused. */
export const MANY_FILES = 10;
export const MAX_FILE_MB = 50;

const STATE_LABEL: Record<FileState, string> = {
  verified: "Adds up",
  unverified: "Not checkable",
  broken: "Does not add up",
  "needs-look": "Needs a look",
  unreadable: "Could not read",
};
const STATE_TONE: Record<FileState, string> = {
  verified: "bg-success-soft text-success",
  unverified: "bg-warning-soft text-warning",
  broken: "bg-danger/10 text-danger",
  "needs-look": "bg-warning-soft text-warning",
  unreadable: "bg-danger/10 text-danger",
};

export interface ExistingAccount {
  id: string;
  name: string;
  institution: string;
  kind: string;
}

export function StatementStep(props: {
  views: StatementView[];
  plans: AccountPlan[];
  rejected: { filename: string; error: string }[];
  busy: boolean;
  progress: string;
  currency: string;
  banks: readonly string[];
  types: readonly string[];
  existing: ExistingAccount[];
  names: Record<string, string>;
  targets: Record<string, string>;
  onAdd: (files: File[]) => void;
  onLeave: (id: string, left: boolean) => void;
  onFix: (id: string, fix: ChosenFix) => void;
  onIdentify: (ids: string[], bank: string, accountType: string) => void;
  onName: (key: string, name: string) => void;
  onTarget: (key: string, accountId: string) => void;
  onDismiss: (filename: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const total = props.views.length;
  const show = (v: bigint) => formatMoney(money(v, props.currency));
  const pick = (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (files.length) props.onAdd(files);
  };

  return (
    <>
      <p className="text-sm font-medium text-primary-text">{trl("Step 3 · Statements")}</p>
      <h1 id="setup-heading" className="mt-2 text-3xl font-semibold tracking-tight">
        {trl("Add your statements, as many as you like.")}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {trl("Choose Excel or CSV files from any of your accounts. We find the columns, the bank, the account and the dates ourselves, and check that every balance adds up. Nothing is imported until you finish setup.")}
      </p>
      <input
        ref={inputRef}
        className="sr-only"
        type="file"
        multiple
        accept=".xls,.xlsx,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        aria-label={trl("Choose bank statements")}
        data-testid="statement-input"
        onChange={(e) => {
          pick(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          pick(e.dataTransfer.files);
        }}
        disabled={props.busy}
        className={cn(
          "mt-5 flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/40 p-5 text-center transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          drag ? "border-primary bg-primary-soft/40" : "border-input",
        )}
      >
        {props.busy ? (
          <span role="status">{props.progress || "Reading your files…"}</span>
        ) : (
          <>
            <Upload className="size-6 text-primary-text" aria-hidden="true" />
            <span className="font-medium">{total ? "Add more statements" : "Choose statements, or drop them here"}</span>
            <span className="text-sm text-muted-foreground">
              Excel .xls / .xlsx or CSV · up to {MAX_FILE_MB} MB each · no limit on how many
            </span>
          </>
        )}
      </button>
      {total > MANY_FILES ? (
        <p role="status" className="mt-3 rounded-lg bg-warning-soft p-3 text-xs text-warning">
          That is {total} files. Reading and checking them takes a little longer, and you will see each account below as
          it is found. You can carry on; nothing is lost if you wait.
        </p>
      ) : null}

      {props.rejected.length ? (
        <ul className="mt-3 space-y-2" aria-label={trl("Files that could not be used")}>
          {props.rejected.map((r) => (
            <li key={r.filename} className="flex items-start gap-2 rounded-lg bg-danger/10 p-3 text-xs text-danger">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{r.filename}</span> · {r.error}. Try the original file from your bank.
              </span>
              <button type="button" aria-label={`Dismiss ${r.filename}`} onClick={() => props.onDismiss(r.filename)}>
                <X className="size-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 space-y-4">
        {props.plans.map((p) => (
          <section
            key={p.key}
            className="rounded-xl border border-border p-4"
            aria-label={`${p.bank || "Unknown bank"} ${p.accountType}`.trim()}
            data-testid="account-card"
          >
            <div className="flex flex-wrap items-center gap-3">
              <BankLogo name={p.bank} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {p.bank || "Bank not recognised"}
                  {p.accountType ? ` · ${p.accountType}` : ""}
                  {p.ending ? ` · ending ${p.ending}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">
                  {p.views.length} statement{p.views.length === 1 ? "" : "s"} · {p.transactions} transactions
                  {p.periodFrom && p.periodTo ? ` · ${dateLabel(p.periodFrom)} to ${dateLabel(p.periodTo)}` : ""}
                </p>
                {p.openingMinor !== null && p.closingMinor !== null ? (
                  <p className="text-xs text-muted-foreground">
                    Starts at {show(p.openingMinor)} · ends at {show(p.closingMinor)}
                  </p>
                ) : null}
              </div>
            </div>

            {p.needsCheck ? (
              <div className="mt-3 rounded-lg bg-warning-soft p-3 text-xs text-warning" role="status">
                <p>{p.reason}</p>
                <div className="mt-2 flex flex-wrap gap-2 text-foreground">
                  <select
                    aria-label={trl("Bank for these statements")}
                    className="min-h-9 rounded-md border border-input bg-background px-2 text-sm"
                    value={p.bank}
                    onChange={(e) => props.onIdentify(p.views.map((v) => v.entry.id), e.target.value, p.accountType)}
                  >
                    <option value="">{trl("Choose bank")}</option>
                    {[...new Set([...props.banks, p.bank])].filter(Boolean).map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={trl("Account type for these statements")}
                    className="min-h-9 rounded-md border border-input bg-background px-2 text-sm"
                    value={p.accountType}
                    onChange={(e) => props.onIdentify(p.views.map((v) => v.entry.id), p.bank, e.target.value)}
                  >
                    <option value="">{trl("Choose type")}</option>
                    {props.types.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium">
                Add these to
                <select
                  className="min-h-10 rounded-md border border-input bg-background px-2 text-sm"
                  value={props.targets[p.key] ?? p.existingAccountId ?? ""}
                  onChange={(e) => props.onTarget(p.key, e.target.value)}
                >
                  <option value="">{trl("A new account")}</option>
                  {props.existing.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.institution || a.kind}
                    </option>
                  ))}
                </select>
              </label>
              {(props.targets[p.key] ?? p.existingAccountId ?? "") === "" ? (
                <label className="grid gap-1 text-xs font-medium">
                  Name of the new account
                  <input
                    className="min-h-10 rounded-md border border-input bg-background px-3 text-sm"
                    value={props.names[p.key] ?? ""}
                    onChange={(e) => props.onName(p.key, e.target.value)}
                    maxLength={80}
                  />
                </label>
              ) : (
                <p className="self-center text-xs text-muted-foreground">
                  {trl("The existing account keeps its own opening balance.")}
                </p>
              )}
            </div>

            {p.continuityNotes.map((n) => (
              <p key={n} className="mt-2 rounded-lg bg-warning-soft p-2 text-xs text-warning" role="status">
                {n}
              </p>
            ))}

            <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
              {p.views.map((v) => (
                <li key={v.entry.id} className="p-3 text-sm" data-testid="statement-row">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileSpreadsheet className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-medium">{v.entry.filename}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-xs", STATE_TONE[v.state])}>
                      {v.state === "verified" ? (
                        <CheckCircle2 className="mr-1 inline size-3" aria-hidden="true" />
                      ) : v.state === "unverified" ? (
                        <ShieldQuestion className="mr-1 inline size-3" aria-hidden="true" />
                      ) : null}
                      {STATE_LABEL[v.state]}
                    </span>
                    <button
                      type="button"
                      className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                      onClick={() => props.onLeave(v.entry.id, true)}
                    >
                      {trl("Remove")}
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {v.rows.length} transactions
                    {v.periodFrom && v.periodTo ? ` · ${dateLabel(v.periodFrom)} to ${dateLabel(v.periodTo)}` : ""} ·{" "}
                    {v.note}
                  </p>
                  {v.entry.truncated ? (
                    <p className="mt-1 text-xs text-warning">
                      {trl("Only the first 20,000 rows were read. Split the file to bring in the rest.")}
                    </p>
                  ) : null}
                  {v.state === "needs-look" ? (
                    <div className="mt-2">
                      <RowIssuesPanel issues={v.analysis.issues} onChoose={(fix) => props.onFix(v.entry.id, fix)} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
