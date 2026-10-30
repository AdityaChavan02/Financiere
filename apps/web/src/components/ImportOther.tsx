import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileInput, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api, download, upload } from "@/lib/api";
import { dateLabel, fmt } from "@/lib/money";
import { errorMessage, invalidateMoney, useAccounts } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Summary {
  format: string;
  counts: {
    transactions: number;
    trades: number;
    accounts: number;
    categories: number;
    merchants: number;
    rules: number;
  };
  dateFrom: string | null;
  dateTo: string | null;
  inMinor: string;
  outMinor: string;
  currency: string;
  accountNames: { name: string; existingId: string | null; transactions: number; trades: number }[];
  newCategories: string[];
  tags: string[];
  transferLikeCount: number;
  warnings: string[];
  rows: { date: string; payee: string; amountMinor: string; account: string }[];
  rowsTruncated: boolean;
}
interface Result {
  batchId: string;
  transactions: number;
  duplicates: number;
  deletedEarlier?: number;
  trades: number;
  accountsCreated: number;
  categoriesCreated: number;
  merchantsCreated: number;
  rulesCreated: number;
  transfersFound: number;
  promoted?: number;
  possibleDuplicates?: number;
  refundsFound?: number;
}

const FORMAT_LABEL: Record<string, string> = {
  qif: "QIF (Quicken and others)",
  ofx: "OFX / QFX bank file",
  mint: "Mint export",
  ynab: "YNAB export",
  actual: "Actual Budget export",
  pdf: "PDF statement",
  trades: "List of trades",
  accounts: "List of accounts",
  categories: "List of categories",
  merchants: "List of merchants",
  rules: "List of rules",
};

const TEMPLATES = [
  ["accounts", "Accounts"],
  ["categories", "Categories"],
  ["merchants", "Merchants"],
  ["trades", "Trades"],
  ["rules", "Rules"],
  ["transactions", "Transactions"],
] as const;

/** Everything that is not a plain bank-statement CSV: detected from the file, reviewed, then imported. */
export function ImportOther() {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [session, setSession] = useState<{ id: string; filename: string; summary: Summary } | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({}); // name -> accountId | "__create__"
  const [done, setDone] = useState<Result | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);

  async function pick(file: File) {
    setError(undefined);
    setBusy(true);
    try {
      const r = await upload<{ sessionId: string; filename: string; summary: Summary }>(
        "/api/import/stage",
        file,
      );
      const initial: Record<string, string> = {};
      for (const a of r.summary.accountNames) initial[a.name] = a.existingId ?? (a.name ? "__create__" : "");
      setChoices(initial);
      setSession({ id: r.sessionId, filename: r.filename, summary: r.summary });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function pickBatch(files: File[]) {
    if (files.length > 10) {
      setError("Choose up to 10 files per batch. Start another batch for the rest.");
      return;
    }
    if (files.some((file) => file.size > 25 * 1024 * 1024)) {
      setError(
        "Each file must be 25 MB or smaller for now. Resumable large-file uploads are not yet available.",
      );
      return;
    }
    setDone(null);
    setPendingFiles(files.slice(1));
    if (files[0]) void pick(files[0]);
  }

  async function commit() {
    if (!session) return;
    const accountMap: Record<string, { accountId: string } | { create: true }> = {};
    for (const a of session.summary.accountNames) {
      if (a.transactions + a.trades === 0 && !choices[a.name]) continue;
      const c = choices[a.name];
      if (!c) {
        setError(a.name ? `Choose an account for “${a.name}”` : "Choose the account this file is for");
        return;
      }
      accountMap[a.name] = c === "__create__" ? { create: true } : { accountId: c };
    }
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<Result>(`/api/import/sessions/${session.id}/commit`, {
        method: "POST",
        body: { accountMap, createCategories: true },
      });
      await invalidateMoney(qc);
      await qc.invalidateQueries({ queryKey: ["import-batches"] });
      setDone(r);
      setSession(null);
      const [next, ...remaining] = pendingFiles;
      setPendingFiles(remaining);
      if (next) void pick(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const s = session?.summary;
  const acctOptions = (accounts.data ?? [])
    .filter((a) => !a.archived)
    .map((a) => ({ value: a.id, label: a.name }));

  return (
    <>
      <Card className="mt-6">
        <CardHeader
          title={trl("Other kinds of file")}
          description={trl("Choose up to 10 QIF, OFX, Mint, YNAB, Actual, PDF or supported list files per batch. Each file is reviewed before it is imported.")}
        />
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" loading={busy} onClick={() => input.current?.click()}>
              <FileInput aria-hidden="true" /> Choose up to 10 files
            </Button>
            <input
              ref={input}
              type="file"
              className="sr-only"
              aria-label={trl("Choose a file to import")}
              accept=".qif,.ofx,.qfx,.csv,.xlsx,.pdf"
              multiple
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length) pickBatch(files);
                e.target.value = "";
              }}
            />
          </div>
          {error && !session ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Need a starting file?{" "}
            {TEMPLATES.map(([k, label], i) => (
              <span key={k}>
                <button
                  type="button"
                  className="cursor-pointer text-primary-text underline-offset-2 hover:underline"
                  onClick={() =>
                    void download(`/api/import/templates/${k}`, `financer-${k}-template.csv`).catch((e) =>
                      toast.error(errorMessage(e)),
                    )
                  }
                >
                  {label}
                </button>
                {i < TEMPLATES.length - 1 ? ", " : ""}
              </span>
            ))}
            .
          </p>
          {done ? (
            <div role="status" className="rounded-lg bg-success-soft px-4 py-3 text-sm text-success">
              <p className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="size-4" aria-hidden="true" /> Imported
              </p>
              <p className="mt-1">
                {done.transactions} transaction{done.transactions === 1 ? "" : "s"}
                {done.trades ? `, ${done.trades} trade${done.trades === 1 ? "" : "s"}` : ""}
                {done.duplicates ? `, ${done.duplicates} already there` : ""}{done.deletedEarlier ? `, ${done.deletedEarlier} you deleted earlier were left out` : ""}
                {done.promoted
                  ? `, ${done.promoted} pending payment${done.promoted === 1 ? "" : "s"} posted`
                  : ""}
                {done.accountsCreated
                  ? `, ${done.accountsCreated} new account${done.accountsCreated === 1 ? "" : "s"}`
                  : ""}
                {done.categoriesCreated
                  ? `, ${done.categoriesCreated} new categor${done.categoriesCreated === 1 ? "y" : "ies"}`
                  : ""}
                {done.rulesCreated ? `, ${done.rulesCreated} rule${done.rulesCreated === 1 ? "" : "s"}` : ""}
                {done.transfersFound
                  ? `. ${done.transfersFound} possible transfer${done.transfersFound === 1 ? "" : "s"} to confirm in Transactions`
                  : ""}
                {done.possibleDuplicates
                  ? `. ${done.possibleDuplicates} row${done.possibleDuplicates === 1 ? "" : "s"} may already be in your books: keep or remove ${done.possibleDuplicates === 1 ? "it" : "them"} at the top of this page`
                  : ""}
                {done.refundsFound
                  ? `. ${done.refundsFound} credit${done.refundsFound === 1 ? "" : "s"} may be refunds, to match in Transactions`
                  : ""}
                .
              </p>
            </div>
          ) : null}
          {pendingFiles.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {pendingFiles.length} file{pendingFiles.length === 1 ? "" : "s"} queued; each is reviewed before
              it is imported.
            </p>
          ) : null}
        </CardBody>
      </Card>

      <Dialog
        open={!!session}
        onOpenChange={(o) => {
          if (!o) {
            setSession(null);
            setPendingFiles([]);
          }
        }}
      >
        <DialogContent
          title={trl("Review before importing")}
          description={session ? `${session.filename} · ${FORMAT_LABEL[s?.format ?? ""] ?? s?.format}` : ""}
          side="right"
          className="max-w-xl"
        >
          {s ? (
            <div className="space-y-5">
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {s.counts.transactions > 0 ? (
                  <div className="rounded-lg bg-muted p-3">
                    <dt className="text-xs text-muted-foreground">{trl("Transactions")}</dt>
                    <dd className="tnum text-base font-semibold">{s.counts.transactions}</dd>
                    <dd className="text-xs text-muted-foreground">
                      {s.dateFrom ? `${dateLabel(s.dateFrom)} to ${dateLabel(s.dateTo ?? s.dateFrom)}` : ""}
                    </dd>
                  </div>
                ) : null}
                {s.counts.transactions > 0 ? (
                  <div className="rounded-lg bg-muted p-3">
                    <dt className="text-xs text-muted-foreground">{trl("In / out")}</dt>
                    <dd className="tnum text-base font-semibold">
                      {fmt(BigInt(s.inMinor), s.currency)} / {fmt(BigInt(s.outMinor), s.currency)}
                    </dd>
                  </div>
                ) : null}
                {s.counts.trades > 0 ? (
                  <div className="rounded-lg bg-muted p-3">
                    <dt className="text-xs text-muted-foreground">{trl("Trades")}</dt>
                    <dd className="tnum text-base font-semibold">{s.counts.trades}</dd>
                  </div>
                ) : null}
                {s.counts.accounts + s.counts.categories + s.counts.merchants + s.counts.rules > 0 ? (
                  <div className="rounded-lg bg-muted p-3">
                    <dt className="text-xs text-muted-foreground">{trl("Records")}</dt>
                    <dd className="text-sm">
                      {[
                        s.counts.accounts ? `${s.counts.accounts} accounts` : "",
                        s.counts.categories ? `${s.counts.categories} categories` : "",
                        s.counts.merchants ? `${s.counts.merchants} merchants` : "",
                        s.counts.rules ? `${s.counts.rules} rules` : "",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {s.rows.length > 0 ? (
                <details className="rounded-md border border-border p-3 text-sm" open>
                  <summary className="cursor-pointer font-medium">
                    Every row this file adds ({s.counts.transactions})
                  </summary>
                  <div tabIndex={0} role="region" aria-label={trl("Every row in this file")} className="mt-2 max-h-80 overflow-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <table className="w-full min-w-[480px] text-sm">
                      <caption className="sr-only">{trl("Rows to be imported")}</caption>
                      <thead className="sticky top-0 bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-3 py-2 font-medium">{trl("Date")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{trl("Payee or description")}</th>
                          <th scope="col" className="px-3 py-2 font-medium">{trl("Account")}</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">{trl("Amount")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.rows.map((r, i) => (
                          <tr key={i} className="border-t border-border/60">
                            <td className="tnum whitespace-nowrap px-3 py-2 text-muted-foreground">{dateLabel(r.date)}</td>
                            <td className="max-w-[18rem] truncate px-3 py-2">{r.payee}</td>
                            <td className="px-3 py-2 text-muted-foreground">{r.account || "This file"}</td>
                            <td className="tnum px-3 py-2 text-right">{fmt(r.amountMinor, s.currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {s.rowsTruncated ? (
                    <p className="mt-2 text-warning" role="status">
                      This file has more rows than the review shows. Nothing past the first {s.rows.length} is shown, so split the file and review each part before importing.
                    </p>
                  ) : null}
                </details>
              ) : null}

              {s.accountNames.some((a) => a.transactions + a.trades > 0) ? (
                <fieldset className="space-y-3">
                  <legend className="mb-1 text-sm font-medium">{trl("Which account is each one?")}</legend>
                  {s.accountNames
                    .filter((a) => a.transactions + a.trades > 0)
                    .map((a) => (
                      <Field
                        key={a.name}
                        label={
                          a.name
                            ? `“${a.name}” (${a.transactions + a.trades} rows)`
                            : `This file (${a.transactions + a.trades} rows)`
                        }
                      >
                        {(p) => (
                          <Select
                            {...p}
                            value={choices[a.name] ?? ""}
                            onValueChange={(v) => setChoices((c) => ({ ...c, [a.name]: v }))}
                            options={[
                              ...(a.name
                                ? [{ value: "__create__", label: `Create “${a.name}” as a new account` }]
                                : []),
                              ...acctOptions,
                            ]}
                            placeholder={trl("Choose an account")}
                          />
                        )}
                      </Field>
                    ))}
                </fieldset>
              ) : null}

              {s.newCategories.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  New categories will be created: {s.newCategories.slice(0, 8).join(", ")}
                  {s.newCategories.length > 8 ? ` and ${s.newCategories.length - 8} more` : ""}.
                </p>
              ) : null}
              {s.transferLikeCount > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {s.transferLikeCount} entries are marked as transfers between accounts. They will be paired
                  for you to confirm.
                </p>
              ) : null}
              {s.warnings.length > 0 ? (
                <div role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
                  <p className="flex items-center gap-2 font-medium">
                    <TriangleAlert className="size-4" aria-hidden="true" /> Please check
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {s.warnings.slice(0, 6).map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                    {s.warnings.length > 6 ? <li>and {s.warnings.length - 6} more</li> : null}
                  </ul>
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <DialogClose asChild>
                  <Button variant="secondary">{trl("Cancel")}</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  loading={busy}
                  disabled={s.rowsTruncated}
                  onClick={() => void commit()}
                >
                  {trl("Import")}
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
