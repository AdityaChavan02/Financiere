import {
  type ColumnMapping,
  DEFAULT_CURRENCY,
  dateOrderWarning,
  applyFixesToTable,
  applyRepair,
  type ChosenFix,
  findRepair,
  chooseMapping,
  gateStatement,
  layoutSignature,
  type Repair,
  detectHeaderRow,
  formatLocale,
  type ImportRow,
  isCompleteMapping,
  normalizeRows,
  suggestMapping,
  type Table,
} from "@financer/core";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, CheckCircle2, FileSpreadsheet, FileUp, TriangleAlert, Undo2, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { DuplicateReview } from "@/components/DuplicateReview";
import { ImportCategories } from "@/components/ImportCategories";
import { ImportOther } from "@/components/ImportOther";
import { RowIssuesPanel } from "@/components/RowIssues";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { ApiError, api, upload } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, invalidateMoney, useAccounts, useContinuity, useImportBatches } from "@/lib/queries";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
type Step = "upload" | "map" | "review" | "done";

interface Parsed {
  filename: string;
  rows: Table;
  truncated: boolean;
}

const STEPS: { id: Step; label: string }[] = [
  { id: "upload", label: "Choose file" },
  { id: "map", label: "Match columns" },
  { id: "review", label: "Review" },
  { id: "done", label: "Done" },
];

export function ImportPage() {
  const accounts = useAccounts();
  const batches = useImportBatches();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>("upload");
  const [accountId, setAccountId] = useState("");
  const continuity = useContinuity(accountId || undefined);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<Partial<ColumnMapping>>({});
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
    batchId: string;
    deletedEarlier?: number;
    promoted?: number;
    possibleDuplicates?: number;
    refundsFound?: number;
  } | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [layoutNote, setLayoutNote] = useState<"remembered" | "dropped" | null>(null);
  // categories chosen in the review step, by payee
  const [categoryChoices, setCategoryChoices] = useState<Record<string, string>>({});
  const [dragOver, setDragOver] = useState(false);
  const [repairs, setRepairs] = useState<Repair[]>([]);
  const [fixes, setFixes] = useState<ChosenFix[]>([]);
  const [fileQueue, setFileQueue] = useState<File[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const account = (accounts.data ?? []).find((a) => a.id === accountId);
  const currency = account?.currency ?? DEFAULT_CURRENCY;

  const headers = parsed ? (parsed.rows[headerRow] ?? []) : [];
  const columnOptions = headers.map((h, i) => ({
    value: String(i),
    label: `${i + 1}. ${String(h ?? "").trim() || "(blank)"}`,
  }));

  const normalized = useMemo(() => {
    if (!parsed || !isCompleteMapping(mapping)) return null;
    // the choices the person made for rows that could not be read as they stand; the file itself is never changed
    const table = fixes.length > 0 ? applyFixesToTable(parsed.rows, mapping, fixes) : parsed.rows;
    const res = normalizeRows(table, headerRow, mapping, currency);
    // the repairs the person chose, applied in the order they were chosen
    const rows = repairs.reduce((current, repair) => applyRepair(current, repair.op), res.rows);
    return { ...res, rows, proof: gateStatement(rows, {}, currency) };
  }, [parsed, mapping, headerRow, currency, repairs, fixes]);

  // when the statement does not add up, every explanation the balances allow, most likely first
  const repairSearch = useMemo(
    () => (normalized && normalized.proof.status === "broken" ? findRepair(normalized.rows, currency) : null),
    [normalized, currency],
  );

  const dateWarning = useMemo(
    () => (parsed ? dateOrderWarning(parsed.rows, headerRow, mapping) : null),
    [parsed, headerRow, mapping],
  );

  async function handleFile(file: File) {
    setError(undefined);
    if (!accountId) {
      setError("Choose the account this statement belongs to first.");
      return;
    }
    setParsing(true);
    try {
      const res = await upload<{ filename: string; rows: Table; truncated: boolean }>(
        "/api/import/parse",
        file,
      );
      const h = detectHeaderRow(res.rows);
      // a layout remembered from an earlier statement with the same headings, proved again on this file before it is used
      const sig = layoutSignature(res.rows[h] ?? []);
      const stored = sig
        ? await api<{ mapping: Partial<ColumnMapping> | null }>(`/api/import/layouts?signature=${encodeURIComponent(sig)}`).catch(() => null)
        : null;
      const choice = chooseMapping(res.rows, h, suggestMapping(res.rows[h] ?? []), stored?.mapping ?? null, currency);
      setLayoutNote(choice.note === null ? null : choice.source === "remembered" ? "remembered" : "dropped");
      setCategoryChoices({});
      setParsed({ filename: res.filename || file.name, rows: res.rows, truncated: res.truncated });
      setHeaderRow(h);
      setRepairs([]);
      setFixes([]);
      setMapping(choice.mapping);
      setStep("map");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That file could not be read.");
    } finally {
      setParsing(false);
    }
  }

  function selectFiles(files: File[]) {
    if (files.length > 10) {
      setError("Choose up to 10 statement files per batch. Add more in another batch.");
      return;
    }
    if (!files.length) return;
    setFileQueue(files);
    setQueueIndex(0);
    void handleFile(files[0]!);
  }

  function continueBatch() {
    const nextIndex = queueIndex + 1;
    const nextFile = fileQueue[nextIndex];
    if (!nextFile) return reset();
    setQueueIndex(nextIndex);
    setParsed(null);
    setResult(null);
    setRepairs([]);
      setFixes([]);
    setMapping({});
    setStep("upload");
    void handleFile(nextFile);
  }

  const setCol = (key: keyof ColumnMapping) => (v: string) => {
    setRepairs([]);
      setFixes([]);
    setMapping((m) => {
      const next = { ...m };
      if (v === "") delete next[key];
      else (next as Record<string, unknown>)[key] = Number(v);
      // a single signed amount column and separate debit/credit columns are mutually exclusive
      if (key === "amount" && v !== "") {
        delete next.debit;
        delete next.credit;
      }
      if ((key === "debit" || key === "credit") && v !== "") delete next.amount;
      return next;
    });
  };

  async function commit() {
    if (!normalized || !account || !parsed) return;
    setCommitting(true);
    setError(undefined);
    try {
      const body = {
        accountId: account.id,
        filename: parsed.filename,
        repairsApplied: repairs.length,
        // kept by the server only when the statement's balances add up
        layout: { signature: layoutSignature(parsed.rows[headerRow] ?? []), mapping },
        categoryChoices: Object.entries(categoryChoices)
          .filter(([payee]) => normalized.rows.some((r) => r.description === payee))
          .map(([payee, categoryId]) => ({ payee, categoryId })),
        rows: normalized.rows.map((r: ImportRow) => ({
          line: r.line,
          date: r.date,
          description: r.description,
          reference: r.reference,
          amountMinor: r.amountMinor.toString(),
          balanceMinor: r.balanceMinor === null ? null : r.balanceMinor.toString(),
        })),
      };
      const res = await api<{ imported: number; skipped: number; batchId: string }>("/api/import/commit", {
        method: "POST",
        body,
      });
      setResult(res);
      setStep("done");
      await invalidateMoney(qc);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCommitting(false);
    }
  }

  async function undo(batchId: string) {
    try {
      const r = await api<{ removed: number; kept?: number }>(`/api/import/batches/${batchId}`, { method: "DELETE" });
      toast.success(
        `Removed ${r.removed} transactions${r.kept ? `. Kept ${r.kept} you had changed since the import` : ""}`,
      );
      await invalidateMoney(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  function reset() {
    setStep("upload");
    setParsed(null);
    setResult(null);
    setRepairs([]);
      setFixes([]);
    setMapping({});
    setError(undefined);
    setFileQueue([]);
    setQueueIndex(0);
  }

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const usesSplit = mapping.debit !== undefined || mapping.credit !== undefined;

  return (
    <>
      <PageHeader
        title={trl("Import")}
        description={trl("Bring in bank data, scan a paper document, or save a file for reference. Nothing is added until you review it.")}
      />

      <section aria-label={trl("Choose how to import")} className="mb-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-primary bg-primary-soft p-4" aria-current="step">
          <FileSpreadsheet className="size-5 text-primary-text" aria-hidden="true" />
          <h2 className="mt-2 text-sm font-semibold">{trl("Import financial data")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {trl("Bank statements, spreadsheets and supported finance exports.")}
          </p>
        </div>
        <Link to="/scan" className="rounded-lg border border-border p-4 transition-colors hover:bg-accent">
          <Camera className="size-5 text-primary-text" aria-hidden="true" />
          <h2 className="mt-2 text-sm font-semibold">{trl("Scan or take a photo")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {trl("Use OCR for receipts, bills, policies and statements.")}
          </p>
        </Link>
        <Link
          to="/documents"
          className="rounded-lg border border-border p-4 transition-colors hover:bg-accent"
        >
          <FileUp className="size-5 text-primary-text" aria-hidden="true" />
          <h2 className="mt-2 text-sm font-semibold">{trl("Save a document")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {trl("Keep PDFs, office files and images with your records.")}
          </p>
        </Link>
      </section>

      <DuplicateReview canWrite />

      <ol className="mb-6 flex flex-wrap items-center gap-2 text-sm" aria-label={trl("Progress")}>
        {STEPS.map((s, i) => (
          <li
            key={s.id}
            aria-current={i === stepIndex ? "step" : undefined}
            className="flex items-center gap-2"
          >
            <span
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-xs font-semibold",
                i < stepIndex
                  ? "bg-success text-white dark:text-[#0b0d12]"
                  : i === stepIndex
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground",
              )}
            >
              {i < stepIndex ? <CheckCircle2 className="size-4" aria-hidden="true" /> : i + 1}
            </span>
            <span className={cn(i === stepIndex ? "font-medium" : "text-muted-foreground")}>{s.label}</span>
            {i < STEPS.length - 1 ? (
              <span className="mx-1 hidden h-px w-6 bg-border sm:block" aria-hidden="true" />
            ) : null}
          </li>
        ))}
      </ol>

      {error ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {error}
        </div>
      ) : null}

      {step === "upload" ? (
        <Card>
          <CardHeader title={trl("Which account is this for?")} />
          <CardBody className="space-y-5">
            <Field label={trl("Account")} required>
              {(p) => (
                <Select
                  {...p}
                  value={accountId}
                  onValueChange={setAccountId}
                  options={(accounts.data ?? [])
                    .filter((a) => !a.archived)
                    .map((a) => ({ value: a.id, label: a.name }))}
                  placeholder={trl("Choose an account")}
                />
              )}
            </Field>
            {(accounts.data ?? []).length === 0 && !accounts.isPending ? (
              <p className="text-sm text-muted-foreground">
                You need an account first.{" "}
                <Link className="text-primary-text underline" to="/accounts?new=1">
                  {trl("Add one")}
                </Link>
                .
              </p>
            ) : null}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop is an enhancement; the file input below is the accessible path */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                selectFiles(Array.from(e.dataTransfer.files));
              }}
              className={cn(
                "flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors",
                dragOver ? "border-primary bg-primary-soft" : "border-input",
              )}
            >
              <Upload className="size-8 text-muted-foreground" aria-hidden="true" />
              <p className="font-medium">{trl("Drop your statement here")}</p>
              <p className="text-sm text-muted-foreground">
                {trl("or choose up to 10 files. CSV and Excel (.xls/.xlsx), 25 MB per file.")}
              </p>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                id="statement-file"
                aria-label={trl("Statement file")}
                onChange={(e) => {
                  const selected = Array.from(e.target.files ?? []);
                  if (selected.length) selectFiles(selected);
                  e.target.value = "";
                }}
              />
              {fileQueue.length > 1 ? (
                <p className="text-xs text-muted-foreground">
                  Batch: {queueIndex + 1} of {fileQueue.length} files · reviewed and imported one at a time
                </p>
              ) : null}
              <Button variant="primary" loading={parsing} onClick={() => fileInput.current?.click()}>
                <FileSpreadsheet aria-hidden="true" /> Choose files
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {step === "map" && parsed ? (
        <Card>
          <CardHeader
            title={trl("Match the columns")}
            description={`${parsed.filename} · ${parsed.rows.length} rows read${parsed.truncated ? " (first 20,000)" : ""}`}
          />
          <CardBody className="space-y-5">
            <p className="text-sm text-muted-foreground">
              {layoutNote === "remembered"
                ? trl("The columns were matched the way they were the last time this layout was imported and checked. Fix any that look wrong.")
                : layoutNote === "dropped"
                  ? trl("A layout remembered from an earlier import no longer fits this file, so the columns were guessed afresh from the header row. Fix any that look wrong.")
                  : trl("We guessed these from the header row. Fix any that look wrong.")}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={trl("Header row")} help="The row that names the columns.">
                {(p) => (
                  <Select
                    {...p}
                    value={String(headerRow)}
                    onValueChange={(v) => {
                      const h = Number(v);
                      setHeaderRow(h);
                      setRepairs([]);
      setFixes([]);
                      setMapping(suggestMapping(parsed.rows[h] ?? []));
                    }}
                    options={parsed.rows.slice(0, 30).map((r, i) => ({
                      value: String(i),
                      label: `Row ${i + 1}: ${
                        r
                          .filter((c) => c !== null && c !== "")
                          .slice(0, 3)
                          .join(" | ") || "(empty)"
                      }`,
                    }))}
                  />
                )}
              </Field>
              <Field label={trl("Date format")} help="For dates like 03/04/2026.">
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.dateOrder ?? "dmy"}
                    onValueChange={(v) => setMapping((m) => ({ ...m, dateOrder: v as "dmy" | "mdy" }))}
                    options={[
                      { value: "dmy", label: "Day / Month / Year (India, UK)" },
                      { value: "mdy", label: "Month / Day / Year (US)" },
                    ]}
                  />
                )}
              </Field>
              {dateWarning ? (
                <p
                  className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning sm:col-span-2"
                  role="status"
                >
                  {dateWarning}
                </p>
              ) : null}
              <Field label={trl("Date")} required>
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.date?.toString() ?? ""}
                    onValueChange={setCol("date")}
                    options={columnOptions}
                    placeholder={trl("Choose column")}
                  />
                )}
              </Field>
              <Field label={trl("Description")} required>
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.description?.toString() ?? ""}
                    onValueChange={setCol("description")}
                    options={columnOptions}
                    placeholder={trl("Choose column")}
                  />
                )}
              </Field>
              {!usesSplit ? (
                <Field label={trl("Amount (one column, +/-)")} help="Use this when money in and out share a column.">
                  {(p) => (
                    <Select
                      {...p}
                      value={mapping.amount?.toString() ?? ""}
                      onValueChange={setCol("amount")}
                      options={columnOptions}
                      allowEmpty
                      emptyLabel={trl("Not used")}
                      placeholder={trl("Not used")}
                    />
                  )}
                </Field>
              ) : null}
              {!usesSplit && mapping.amount !== undefined ? (
                <Field
                  label={trl("Dr / Cr column (optional)")}
                  help="Use this when the amounts have no minus sign and another column says Dr or Cr (or Debit or Credit)."
                >
                  {(p) => (
                    <Select
                      {...p}
                      value={mapping.flag?.toString() ?? ""}
                      onValueChange={setCol("flag")}
                      options={columnOptions}
                      allowEmpty
                      emptyLabel={trl("Not used")}
                      placeholder={trl("Not used")}
                    />
                  )}
                </Field>
              ) : null}
              <Field label={trl("Money out (withdrawal / debit)")}>
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.debit?.toString() ?? ""}
                    onValueChange={setCol("debit")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel={trl("Not used")}
                    placeholder={trl("Not used")}
                  />
                )}
              </Field>
              <Field label={trl("Money in (deposit / credit)")}>
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.credit?.toString() ?? ""}
                    onValueChange={setCol("credit")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel={trl("Not used")}
                    placeholder={trl("Not used")}
                  />
                )}
              </Field>
              <Field label={trl("Reference (optional)")}>
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.reference?.toString() ?? ""}
                    onValueChange={setCol("reference")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel={trl("Not used")}
                    placeholder={trl("Not used")}
                  />
                )}
              </Field>
              <Field label={trl("Balance (optional)")} help="Lets us double-check every row adds up.">
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.balance?.toString() ?? ""}
                    onValueChange={setCol("balance")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel={trl("Not used")}
                    placeholder={trl("Not used")}
                  />
                )}
              </Field>
            </div>
            <div className="flex justify-between gap-2 pt-2">
              <Button variant="secondary" onClick={reset}>
                {trl("Start over")}
              </Button>
              <Button variant="primary" disabled={!normalized} onClick={() => setStep("review")}>
                {trl("Review rows")}
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {step === "review" && normalized && parsed && account ? (
        <Card>
          <CardHeader
            title={trl("Check before importing")}
            description={`${normalized.rows.length} transactions will be added to ${account.name}.`}
          />
          <CardBody className="space-y-5">
            <div className="flex flex-wrap gap-2">
              <Badge tone="success">{normalized.rows.length} ready</Badge>
              {normalized.errors.length > 0 ? (
                <Badge tone="danger">{normalized.errors.length} could not be read</Badge>
              ) : null}
              {normalized.skipped > 0 ? (
                <Badge>{normalized.skipped} blank or total rows skipped</Badge>
              ) : null}
              {normalized.proof.status === "verified" ? (
                <Badge tone="success">
                  <CheckCircle2 className="size-3" aria-hidden="true" /> Adds up to the cent: opening{" "}
                  <MoneyText minor={normalized.proof.openingMinor} currency={currency} tone="plain" showIcon={false} /> and closing{" "}
                  <MoneyText minor={normalized.proof.closingMinor} currency={currency} tone="plain" showIcon={false} />
                </Badge>
              ) : normalized.proof.status === "unverified" ? (
                <Badge tone="warning">
                  <TriangleAlert className="size-3" aria-hidden="true" /> Unverified: this file has no running
                  balance, so its totals cannot be proved
                </Badge>
              ) : (
                <Badge tone="danger">
                  <TriangleAlert className="size-3" aria-hidden="true" /> Does not add up
                </Badge>
              )}
            </div>
            {dateWarning ? (
              <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning" role="status">
                {dateWarning}
              </p>
            ) : null}
            {parsed?.truncated ? (
              <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
                {trl("This file is longer than 20,000 rows, so only the first 20,000 were read. Nothing is imported from a partial file: split it by date range and import each part.")}
              </p>
            ) : null}
            {normalized.proof.status === "broken" ? (
              <div className="space-y-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
                <p>
                  {normalized.proof.message} Nothing is imported until the statement adds up.
                </p>
                {repairSearch?.status === "options" ? (
                  <div className="space-y-2 text-foreground">
                    <p className="font-medium">{trl("Ways to make it add up. Choose one, or go back to the column match:")}</p>
                    <ul className="space-y-2">
                      {repairSearch.options.map((option, i) => (
                        <li key={`${option.op.kind}-${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2">
                          <span className="min-w-0 text-muted-foreground">{option.message}</span>
                          <Button size="sm" variant="secondary" onClick={() => setRepairs((r) => [...r, option])}>
                            {trl("Use this")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">
                      {trl("The file itself is not changed. Each choice is shown below and kept on the import record.")}
                    </p>
                  </div>
                ) : (
                  <p>{trl("Go back to the column match, correct it, and review again.")}</p>
                )}
              </div>
            ) : null}
            {repairs.length > 0 ? (
              <div className="space-y-2 rounded-md border border-border p-3 text-sm">
                <p className="font-medium">Repairs you chose ({repairs.length}), applied to the rows below:</p>
                <ul className="space-y-1">
                  {repairs.map((repair, i) => (
                    <li key={`${repair.op.kind}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                      <span>{repair.message}</span>
                      <Button size="sm" variant="ghost" onClick={() => setRepairs((r) => r.filter((_, j) => j !== i))}>
                        {trl("Undo")}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <RowIssuesPanel
              issues={normalized.issues}
              onChoose={(fix) => setFixes((f) => [...f.filter((x) => x.line !== fix.line), fix])}
            />
            {fixes.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                {fixes.length} row choice{fixes.length === 1 ? "" : "s"} applied.{" "}
                <button type="button" className="underline" onClick={() => setFixes([])}>
                  {trl("Undo them all")}
                </button>
              </p>
            ) : null}
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[520px] text-sm">
                <caption className="sr-only">{trl("Preview of the first transactions")}</caption>
                <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {trl("Date")}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {trl("Description")}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {trl("Amount")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {normalized.rows.slice(0, 15).map((r) => (
                    <tr key={r.line} className="border-t border-border/60">
                      <td className="tnum whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {dateLabel(r.date)}
                      </td>
                      <td className="max-w-[22rem] truncate px-3 py-2">{r.description}</td>
                      <td className="px-3 py-2 text-right">
                        <MoneyText minor={r.amountMinor} currency={currency} showIcon />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {normalized.rows.length > 15 ? (
              <p className="text-sm text-muted-foreground">…and {normalized.rows.length - 15} more.</p>
            ) : null}
            {normalized.rows.length > 0 && normalized.proof.status !== "broken" ? (
              <ImportCategories
                accountId={account.id}
                rows={normalized.rows}
                currency={currency}
                choices={categoryChoices}
                onChoose={(payee, id) => setCategoryChoices((c) => ({ ...c, [payee]: id }))}
              />
            ) : null}
            <p className="text-sm text-muted-foreground">
              {trl("Importing the same file again is safe: rows already in your books are skipped.")}
            </p>
            <div className="flex justify-between gap-2 pt-2">
              <Button variant="secondary" onClick={() => setStep("map")}>
                {trl("Back")}
              </Button>
              <Button
                variant="primary"
                onClick={commit}
                loading={committing}
                disabled={
                  normalized.rows.length === 0 ||
                  parsed?.truncated === true ||
                  normalized.proof.status === "broken" ||
                  normalized.issues.some((i) => i.blocking)
                }
              >
                Import {normalized.rows.length} transactions
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {step === "done" && result ? (
        <Card>
          <CardBody className="flex flex-col items-center gap-3 py-10 text-center" role="status">
            <CheckCircle2 className="size-10 text-success" aria-hidden="true" />
            <h2 className="text-xl font-semibold">{trl("Import complete")}</h2>
            <p className="text-muted-foreground">
              {result.imported} added
              {result.skipped - (result.deletedEarlier ?? 0) > 0
                ? `, ${result.skipped - (result.deletedEarlier ?? 0)} already in your books`
                : ""}
              {result.deletedEarlier ? `, ${result.deletedEarlier} you deleted earlier were left out` : ""}.
            </p>
            {(result.promoted ?? 0) > 0 ? (
              <p className="text-muted-foreground">
                {result.promoted} pending {result.promoted === 1 ? "payment was" : "payments were"} posted by
                this statement instead of being added again.
              </p>
            ) : null}
            {(result.possibleDuplicates ?? 0) > 0 ? (
              <p role="alert" className="text-warning">
                {result.possibleDuplicates} {result.possibleDuplicates === 1 ? "row looks" : "rows look"} like
                something you already had. Keep or remove them in the list at the top of this page.
              </p>
            ) : null}
            {(result.refundsFound ?? 0) > 0 ? (
              <p className="text-muted-foreground">
                {result.refundsFound} {result.refundsFound === 1 ? "credit looks" : "credits look"} like a
                refund; you can match {result.refundsFound === 1 ? "it" : "them"} on the Transactions page.
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <Button asChild variant="primary">
                <Link to={`/transactions?account=${accountId}`}>{trl("See transactions")}</Link>
              </Button>
              <Button variant="secondary" onClick={reset}>
                {trl("Import another batch")}
              </Button>
              {queueIndex < fileQueue.length - 1 ? (
                <Button variant="primary" onClick={continueBatch}>
                  {trl("Review next file")}
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => void undo(result.batchId).then(reset)}>
                <Undo2 aria-hidden="true" /> Undo this import
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {accountId && continuity.data && step === "upload" ? (
        <Card className="mt-6">
          <CardHeader title={trl("How this account’s statements join up")} />
          <CardBody className="space-y-2 text-sm">
            {continuity.data.coveredFrom && continuity.data.coveredTo ? (
              <p>
                Statements cover {dateLabel(continuity.data.coveredFrom)} to {dateLabel(continuity.data.coveredTo)}.
              </p>
            ) : (
              <p className="text-muted-foreground">{trl("No statement for this account has a readable period yet.")}</p>
            )}
            {continuity.data.unverifiedCount > 0 ? (
              <p className="text-muted-foreground">
                {continuity.data.unverifiedCount} statement{continuity.data.unverifiedCount === 1 ? " is" : "s are"}{" "}
                unverified: the file had no usable balance column, so its totals cannot be proved.
              </p>
            ) : null}
            {continuity.data.links.filter((l) => l.message).length > 0 ? (
              <ul className="space-y-1.5">
                {continuity.data.links
                  .filter((l) => l.message)
                  .map((l) => (
                    <li key={`${l.before}-${l.after}`} className="rounded-md bg-warning-soft px-3 py-2 text-warning">
                      {l.message}
                    </li>
                  ))}
              </ul>
            ) : continuity.data.links.length > 0 ? (
              <p className="text-success">{trl("Every statement joins to the next, and the balances carry over.")}</p>
            ) : null}
            {continuity.data.unplaced.length > 0 ? (
              <p className="text-muted-foreground">
                {continuity.data.unplaced.length} statement{continuity.data.unplaced.length === 1 ? "" : "s"} had no
                readable period, so {continuity.data.unplaced.length === 1 ? "it is" : "they are"} not placed in the
                chain.
              </p>
            ) : null}
          </CardBody>
        </Card>
      ) : null}
      {(batches.data ?? []).length > 0 && step === "upload" ? (
        <Card className="mt-6">
          <CardHeader title={trl("Recent imports")} />
          <CardBody>
            <ul className="divide-y divide-border">
              {(batches.data ?? []).slice(0, 8).map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{b.filename || "Statement"}</span>
                    <span className="block text-xs text-muted-foreground">
                      {new Date(b.createdAt).toLocaleString(formatLocale(DEFAULT_CURRENCY))} ·{" "}
                      {b.importedCount} added, {b.skippedCount} skipped ·{" "}
                      {b.verification === "verified" ? "verified to the cent" : "unverified (no balance column)"}
                      {b.periodFrom && b.periodTo
                        ? ` · covers ${dateLabel(b.periodFrom)} to ${dateLabel(b.periodTo)}`
                        : ""}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void undo(b.id)}
                    aria-label={`Undo import ${b.filename}`}
                  >
                    <Undo2 aria-hidden="true" /> Undo
                  </Button>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}
      <ImportOther />
    </>
  );
}

