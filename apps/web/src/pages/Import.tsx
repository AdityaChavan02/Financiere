import {
  type ColumnMapping,
  DEFAULT_CURRENCY,
  detectHeaderRow,
  formatLocale,
  type ImportRow,
  isCompleteMapping,
  normalizeRows,
  suggestMapping,
  type Table,
  verifyRunningBalance,
} from "@financer/core";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, CheckCircle2, FileSpreadsheet, FileUp, TriangleAlert, Undo2, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { DuplicateReview } from "@/components/DuplicateReview";
import { ImportOther } from "@/components/ImportOther";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { ApiError, api, upload } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, invalidateMoney, useAccounts, useImportBatches } from "@/lib/queries";
import { cn } from "@/lib/utils";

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
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<Partial<ColumnMapping>>({});
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
    batchId: string;
    promoted?: number;
    possibleDuplicates?: number;
    refundsFound?: number;
  } | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [dragOver, setDragOver] = useState(false);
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
    const res = normalizeRows(parsed.rows, headerRow, mapping, currency);
    return { ...res, balance: verifyRunningBalance(res.rows) };
  }, [parsed, mapping, headerRow, currency]);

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
      setParsed({ filename: res.filename || file.name, rows: res.rows, truncated: res.truncated });
      setHeaderRow(h);
      setMapping(suggestMapping(res.rows[h] ?? []));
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
    setMapping({});
    setStep("upload");
    void handleFile(nextFile);
  }

  const setCol = (key: keyof ColumnMapping) => (v: string) =>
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

  async function commit() {
    if (!normalized || !account || !parsed) return;
    setCommitting(true);
    setError(undefined);
    try {
      const body = {
        accountId: account.id,
        filename: parsed.filename,
        rows: normalized.rows.map((r: ImportRow) => ({
          date: r.date,
          description: r.description,
          reference: r.reference,
          amountMinor: r.amountMinor.toString(),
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
      const r = await api<{ removed: number }>(`/api/import/batches/${batchId}`, { method: "DELETE" });
      toast.success(`Removed ${r.removed} transactions`);
      await invalidateMoney(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  function reset() {
    setStep("upload");
    setParsed(null);
    setResult(null);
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
        title="Import"
        description="Bring in bank data, scan a paper document, or save a file for reference. Nothing is added until you review it."
      />

      <section aria-label="Choose how to import" className="mb-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-primary bg-primary-soft p-4" aria-current="step">
          <FileSpreadsheet className="size-5 text-primary-text" aria-hidden="true" />
          <h2 className="mt-2 text-sm font-semibold">Import financial data</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Bank statements, spreadsheets and supported finance exports.
          </p>
        </div>
        <Link to="/scan" className="rounded-lg border border-border p-4 transition-colors hover:bg-accent">
          <Camera className="size-5 text-primary-text" aria-hidden="true" />
          <h2 className="mt-2 text-sm font-semibold">Scan or take a photo</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Use OCR for receipts, bills, policies and statements.
          </p>
        </Link>
        <Link
          to="/documents"
          className="rounded-lg border border-border p-4 transition-colors hover:bg-accent"
        >
          <FileUp className="size-5 text-primary-text" aria-hidden="true" />
          <h2 className="mt-2 text-sm font-semibold">Save a document</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Keep PDFs, office files and images with your records.
          </p>
        </Link>
      </section>

      <DuplicateReview canWrite />

      <ol className="mb-6 flex flex-wrap items-center gap-2 text-sm" aria-label="Progress">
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
          <CardHeader title="Which account is this for?" />
          <CardBody className="space-y-5">
            <Field label="Account" required>
              {(p) => (
                <Select
                  {...p}
                  value={accountId}
                  onValueChange={setAccountId}
                  options={(accounts.data ?? [])
                    .filter((a) => !a.archived)
                    .map((a) => ({ value: a.id, label: a.name }))}
                  placeholder="Choose an account"
                />
              )}
            </Field>
            {(accounts.data ?? []).length === 0 && !accounts.isPending ? (
              <p className="text-sm text-muted-foreground">
                You need an account first.{" "}
                <Link className="text-primary-text underline" to="/accounts?new=1">
                  Add one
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
              <p className="font-medium">Drop your statement here</p>
              <p className="text-sm text-muted-foreground">
                or choose up to 10 files. CSV and Excel (.xls/.xlsx), 25 MB per file.
              </p>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                id="statement-file"
                aria-label="Statement file"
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
            title="Match the columns"
            description={`${parsed.filename} · ${parsed.rows.length} rows read${parsed.truncated ? " (first 20,000)" : ""}`}
          />
          <CardBody className="space-y-5">
            <p className="text-sm text-muted-foreground">
              We guessed these from the header row. Fix any that look wrong.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Header row" help="The row that names the columns.">
                {(p) => (
                  <Select
                    {...p}
                    value={String(headerRow)}
                    onValueChange={(v) => {
                      const h = Number(v);
                      setHeaderRow(h);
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
              <Field label="Date format" help="For dates like 03/04/2026.">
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
              <Field label="Date" required>
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.date?.toString() ?? ""}
                    onValueChange={setCol("date")}
                    options={columnOptions}
                    placeholder="Choose column"
                  />
                )}
              </Field>
              <Field label="Description" required>
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.description?.toString() ?? ""}
                    onValueChange={setCol("description")}
                    options={columnOptions}
                    placeholder="Choose column"
                  />
                )}
              </Field>
              {!usesSplit ? (
                <Field label="Amount (one column, +/-)" help="Use this when money in and out share a column.">
                  {(p) => (
                    <Select
                      {...p}
                      value={mapping.amount?.toString() ?? ""}
                      onValueChange={setCol("amount")}
                      options={columnOptions}
                      allowEmpty
                      emptyLabel="Not used"
                      placeholder="Not used"
                    />
                  )}
                </Field>
              ) : null}
              <Field label="Money out (withdrawal / debit)">
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.debit?.toString() ?? ""}
                    onValueChange={setCol("debit")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel="Not used"
                    placeholder="Not used"
                  />
                )}
              </Field>
              <Field label="Money in (deposit / credit)">
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.credit?.toString() ?? ""}
                    onValueChange={setCol("credit")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel="Not used"
                    placeholder="Not used"
                  />
                )}
              </Field>
              <Field label="Reference (optional)">
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.reference?.toString() ?? ""}
                    onValueChange={setCol("reference")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel="Not used"
                    placeholder="Not used"
                  />
                )}
              </Field>
              <Field label="Balance (optional)" help="Lets us double-check every row adds up.">
                {(p) => (
                  <Select
                    {...p}
                    value={mapping.balance?.toString() ?? ""}
                    onValueChange={setCol("balance")}
                    options={columnOptions}
                    allowEmpty
                    emptyLabel="Not used"
                    placeholder="Not used"
                  />
                )}
              </Field>
            </div>
            <div className="flex justify-between gap-2 pt-2">
              <Button variant="secondary" onClick={reset}>
                Start over
              </Button>
              <Button variant="primary" disabled={!normalized} onClick={() => setStep("review")}>
                Review rows
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {step === "review" && normalized && parsed && account ? (
        <Card>
          <CardHeader
            title="Check before importing"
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
              {normalized.balance.checked > 0 ? (
                normalized.balance.ok ? (
                  <Badge tone="success">
                    <CheckCircle2 className="size-3" aria-hidden="true" /> Running balance adds up (
                    {normalized.balance.checked} checks)
                  </Badge>
                ) : (
                  <Badge tone="warning">
                    <TriangleAlert className="size-3" aria-hidden="true" /> Balance does not add up at row{" "}
                    {normalized.balance.firstBreakIndex}
                  </Badge>
                )
              ) : null}
            </div>
            {!normalized.balance.ok ? (
              <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning" role="status">
                The balance column disagrees with the amounts. This usually means money in and out are swapped
                or a column is wrong. Go back and check the column match before importing.
              </p>
            ) : null}
            {normalized.errors.length > 0 ? (
              <details className="rounded-md border border-border p-3 text-sm">
                <summary className="cursor-pointer font-medium">
                  Rows we could not read ({normalized.errors.length})
                </summary>
                <ul className="mt-2 space-y-1 text-muted-foreground">
                  {normalized.errors.slice(0, 20).map((e) => (
                    <li key={e.line}>
                      Line {e.line}: {e.reason}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[520px] text-sm">
                <caption className="sr-only">Preview of the first transactions</caption>
                <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Date
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Description
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Amount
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
            <p className="text-sm text-muted-foreground">
              Importing the same file again is safe: rows already in your books are skipped.
            </p>
            <div className="flex justify-between gap-2 pt-2">
              <Button variant="secondary" onClick={() => setStep("map")}>
                Back
              </Button>
              <Button
                variant="primary"
                onClick={commit}
                loading={committing}
                disabled={normalized.rows.length === 0}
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
            <h2 className="text-xl font-semibold">Import complete</h2>
            <p className="text-muted-foreground">
              {result.imported} added{result.skipped > 0 ? `, ${result.skipped} already in your books` : ""}.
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
                <Link to={`/transactions?account=${accountId}`}>See transactions</Link>
              </Button>
              <Button variant="secondary" onClick={reset}>
                Import another batch
              </Button>
              {queueIndex < fileQueue.length - 1 ? (
                <Button variant="primary" onClick={continueBatch}>
                  Review next file
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => void undo(result.batchId).then(reset)}>
                <Undo2 aria-hidden="true" /> Undo this import
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {(batches.data ?? []).length > 0 && step === "upload" ? (
        <Card className="mt-6">
          <CardHeader title="Recent imports" />
          <CardBody>
            <ul className="divide-y divide-border">
              {(batches.data ?? []).slice(0, 8).map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{b.filename || "Statement"}</span>
                    <span className="block text-xs text-muted-foreground">
                      {new Date(b.createdAt).toLocaleString(formatLocale(DEFAULT_CURRENCY))} ·{" "}
                      {b.importedCount} added, {b.skippedCount} skipped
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
