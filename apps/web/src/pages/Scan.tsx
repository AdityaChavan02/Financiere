import {
  DOC_KIND_LABEL,
  type DocKind,
  documentFromText,
  exponentOf,
  type OcrDocument,
  todayIn,
  type Understood,
  understandDocument,
} from "@financer/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  CheckCircle2,
  CircleAlert,
  ClipboardPaste,
  FileUp,
  Lock,
  ScanLine,
  Undo2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { PageHeader } from "@/components/PageHeader";
import { DraftForm, TallyNote } from "@/components/scan/DraftForm";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { Textarea } from "@/components/ui/form";
import { Checkbox } from "@/components/ui/menu";
import { SidePanel } from "@/components/ui/side-panel";
import { api } from "@/lib/api";
import {
  chooseTier,
  detectGpu,
  deviceHints,
  getEngine,
  getTierPreference,
  loadManifest,
  ReaderError,
  setTierPreference,
  TIERS,
  type TierPreference,
} from "@/lib/ocr/engine";
import type { TierId } from "@/lib/ocr/protocol";
import { type ReadOutcome, type ReadProgress, readFiles } from "@/lib/ocr/read";
import { errorMessage, useMe } from "@/lib/queries";
import { type Applied, applyDraft, buildDraft, type Draft, type Suggest } from "@/lib/scan/drafts";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
type Phase = "idle" | "reading" | "review" | "saving" | "done";

const KIND_CHOICES: DocKind[] = [
  "receipt",
  "bill",
  "invoice",
  "policy",
  "lease",
  "payslip",
  "statement",
  "other",
];

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

/** Photograph or upload a bill, receipt, policy, agreement, pay slip or statement: it is read on this device, sorted, and entered once you confirm. */
export function ScanPage() {
  const me = useMe();
  const qc = useQueryClient();
  const currency = me.data?.household.currency ?? "INR";
  const timezone = me.data?.household.timezone;
  const today = useMemo(() => todayIn(timezone), [timezone]);
  const userName = me.data?.user.name ?? "";
  const manifest = useQuery({ queryKey: ["ocr-manifest"], queryFn: loadManifest, staleTime: 60_000 });
  const installed = (Object.keys(manifest.data?.tiers ?? {}) as TierId[]).filter((t) => t in TIERS);
  const [pref, setPref] = useState<TierPreference>(getTierPreference());
  const [gpu, setGpu] = useState(false);
  useEffect(() => {
    void detectGpu().then(setGpu);
  }, []);
  const tier = chooseTier(installed, pref, { ...deviceHints(), gpu });

  const [phase, setPhase] = useState<Phase>("idle");
  const [files, setFiles] = useState<File[]>([]);
  const [outcome, setOutcome] = useState<ReadOutcome | null>(null);
  const [understood, setUnderstood] = useState<Understood | null>(null);
  const [override, setOverride] = useState<DocKind | undefined>();
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [keep, setKeep] = useState(false);
  const [progress, setProgress] = useState<ReadProgress | null>(null);
  const [engineNote, setEngineNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [applied, setApplied] = useState<Applied | null>(null);
  const [paste, setPaste] = useState("");
  const [highlight, setHighlight] = useState<number | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const previewUrl = useMemo(() => {
    const first = files.find((f) => f.type.startsWith("image/"));
    return first ? URL.createObjectURL(first) : null;
  }, [files]);
  useEffect(() => () => void (previewUrl && URL.revokeObjectURL(previewUrl)), [previewUrl]);

  /** What was read, to the record it should become. Runs again when the person corrects the kind of document. */
  async function analyse(doc: OcrDocument, forced: DocKind | undefined) {
    const u = understandDocument(doc, { today, exponent: exponentOf(currency) }, forced, currency);
    setUnderstood(u);
    setOverride(forced);
    let s: Suggest | null = null;
    const e = u.extracted;
    try {
      const body: Record<string, unknown> | null =
        e.kind === "receipt" || e.kind === "invoice"
          ? {
              kind: e.kind,
              payee: e.data.merchant?.value ?? "",
              ...(e.data.total ? { amountMinor: e.data.total.value.toString() } : {}),
              ...(e.data.date ? { date: e.data.date.value } : {}),
              ...(e.data.paymentMode ? { mode: e.data.paymentMode.value } : {}),
              ...(e.data.last4 ? { last4: e.data.last4.value } : {}),
            }
          : e.kind === "bill"
            ? {
                kind: "bill",
                payee: e.data.biller?.value ?? "",
                ...(e.data.amountDue ? { amountMinor: e.data.amountDue.value.toString() } : {}),
                ...(e.data.dueDate ? { date: e.data.dueDate.value } : {}),
              }
            : e.kind === "policy"
              ? { kind: "policy", ...(e.data.policyNo ? { policyNo: e.data.policyNo.value } : {}) }
              : e.kind === "payslip"
                ? {
                    kind: "payslip",
                    direction: "in",
                    payee: e.data.employer?.value ?? "",
                    ...(e.data.netMinor ? { amountMinor: e.data.netMinor.value.toString() } : {}),
                  }
                : e.kind === "lease" || e.kind === "statement"
                  ? { kind: e.kind === "lease" ? "lease" : "receipt", payee: "" }
                  : null;
      if (body) s = await api<Suggest>("/api/scan/suggest", { method: "POST", body });
    } catch {
      /* suggestions are a help; the form still works without them */
    }
    setSuggest(s);
    setDraft(buildDraft(u, s, { currency, today, userName }));
    setKeep(e.kind === "identity" || e.kind === "other");
    setPhase("review");
  }

  async function start(chosen: File[]) {
    if (chosen.length === 0) return;
    if (chosen.length > 10) {
      setError("Choose up to 10 files per batch. Start another batch for the rest.");
      return;
    }
    if (chosen.some((file) => file.size > 25 * 1024 * 1024)) {
      setError(
        "Each file must be 25 MB or smaller for now. Large-file resumable uploads are not yet available.",
      );
      return;
    }
    setError(undefined);
    setFiles(chosen);
    setPhase("reading");
    setProgress({ page: 1, pages: chosen.length, note: "Getting ready" });
    try {
      const needsReader = chosen.some((f) => !isPdf(f));
      if (needsReader && !tier)
        throw new ReaderError(
          "models-missing",
          "Reading photos on this device is not set up on this server yet.",
        );
      const engine = tier
        ? getEngine(tier, (s) =>
            setEngineNote(
              s.phase === "loading"
                ? "Loading the reader onto this device (first time only)"
                : s.phase === "reading"
                  ? "Reading"
                  : "",
            ),
          )
        : null;
      const out = await readFiles(chosen, engine, setProgress);
      setOutcome(out);
      await analyse(out.doc, undefined);
    } catch (e) {
      setPhase("idle");
      setError(
        e instanceof ReaderError && e.code === "models-missing"
          ? "Reading photos on this device is not set up on this server yet. You can still paste the text of a document below, or upload a PDF that has text in it."
          : e instanceof Error && /decode|bitmap|source image/i.test(e.message)
            ? "This photo could not be opened. Take it as a JPEG or choose a PNG."
            : errorMessage(e),
      );
    }
  }

  async function readPasted() {
    setError(undefined);
    const doc = documentFromText(paste);
    setFiles([]);
    setOutcome({ doc, pages: 1, totalPages: 1, method: "pdf-text", ms: 0, provider: "", rotated: 0 });
    await analyse(doc, undefined);
  }

  async function save() {
    if (!draft) return;
    setError(undefined);
    setPhase("saving");
    try {
      const r = await applyDraft(draft, { currency, today, userName }, keep && files[0] ? files[0] : null);
      await qc.invalidateQueries();
      setApplied(r);
      setPhase("done");
    } catch (e) {
      setError(errorMessage(e));
      setPhase("review");
    }
  }

  function reset() {
    setPhase("idle");
    setFiles([]);
    setOutcome(null);
    setUnderstood(null);
    setDraft(null);
    setSuggest(null);
    setApplied(null);
    setError(undefined);
    setPaste("");
  }

  const tally =
    understood?.extracted.data && "tally" in understood.extracted.data
      ? understood.extracted.data.tally
      : null;
  const kind = understood?.extracted.kind ?? "other";

  return (
    <>
      <PageHeader
        title={trl("Import by scanning")}
        description={trl("A bill, receipt, policy, rent agreement, salary slip or statement. It is read on this device, sorted, and entered only after you check it.")}
        actions={
          phase !== "idle" && phase !== "done" ? (
            <Button variant="ghost" onClick={reset}>
              <Undo2 aria-hidden="true" /> Start over
            </Button>
          ) : undefined
        }
      />

      {error ? (
        <p
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-danger-soft px-4 py-3 text-sm text-danger-ink"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {error}
        </p>
      ) : null}

      {phase === "idle" ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
          <Card>
            <CardBody className="space-y-5 pt-5">
              <div className="flex flex-wrap gap-3">
                <Button variant="primary" size="lg" onClick={() => cameraRef.current?.click()}>
                  <Camera aria-hidden="true" /> Take a photo
                </Button>
                <Button variant="secondary" size="lg" onClick={() => fileRef.current?.click()}>
                  <FileUp aria-hidden="true" /> Choose photos or a PDF
                </Button>
              </div>
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                aria-label={trl("Take a photo of a document")}
                onChange={(e) => void start(Array.from(e.target.files ?? []))}
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/*,application/pdf"
                multiple
                className="sr-only"
                aria-label={trl("Choose photos or PDF files")}
                onChange={(e) => void start(Array.from(e.target.files ?? []))}
              />
              <button
                type="button"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void start(Array.from(e.dataTransfer.files));
                }}
                onClick={() => fileRef.current?.click()}
                className="hidden w-full cursor-pointer rounded-lg border-2 border-dashed border-border p-8 text-center text-sm text-muted-foreground hover:bg-accent sm:block"
              >
                {trl("Or drop photos and PDFs here. Several pages of one document can go together.")}
              </button>
              <ul className="grid gap-1.5 text-sm text-muted-foreground sm:grid-cols-2">
                {[
                  "Receipts and payment screenshots become a payment",
                  "Bills become a bill to pay, with the due date",
                  "Insurance policies become a policy and its premium bill",
                  "Rent agreements become a property, its rent and a monthly bill",
                  "Salary slips become income, checked to add up",
                  "Statements become transactions, without doubling what you have",
                ].map((t) => (
                  <li key={t} className="flex gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-ink" aria-hidden="true" />
                    {t}
                  </li>
                ))}
              </ul>
              <details className="rounded-lg border border-border p-3 text-sm">
                <summary className="flex cursor-pointer items-center gap-2 font-medium">
                  <ClipboardPaste className="size-4" aria-hidden="true" /> Paste the text instead
                </summary>
                <p className="mt-2 text-muted-foreground">
                  {trl("If you already have the words of a document (copied from an email or a PDF), paste them here.")}
                </p>
                <Textarea
                  className="mt-2"
                  rows={6}
                  value={paste}
                  onChange={(e) => setPaste(e.target.value)}
                  aria-label={trl("Text of the document")}
                />
                <Button
                  className="mt-2"
                  variant="secondary"
                  disabled={paste.trim().length < 20}
                  onClick={() => void readPasted()}
                >
                  {trl("Read this text")}
                </Button>
              </details>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={trl("Private by design")} />
            <CardBody className="space-y-3 text-sm">
              <p className="flex gap-2">
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> The photo is read on this
                device. It is not sent anywhere to be read, and it is only saved with the record if you choose
                to keep it.
              </p>
              <p className="text-muted-foreground">
                {trl("Only the few details you confirm (a payee, an amount, a date) are saved to your records.")}
              </p>
              <div>
                <h3 className="font-medium">{trl("Reading quality")}</h3>
                {manifest.isPending ? (
                  <Skeleton className="mt-2 h-20" />
                ) : installed.length === 0 ? (
                  <p className="mt-1 text-muted-foreground">
                    {trl("The reading models are not installed on this server, so photos cannot be read yet. PDFs that contain text, and pasted text, work now. Whoever runs this install can add the models (see the README).")}
                  </p>
                ) : (
                  <fieldset className="mt-1 space-y-1.5">
                    <legend className="sr-only">{trl("Reading quality")}</legend>
                    {(["auto", ...installed] as TierPreference[]).map((t) => (
                      <label key={t} className="flex min-h-10 cursor-pointer items-start gap-2">
                        <input
                          type="radio"
                          name="tier"
                          className="mt-1"
                          checked={pref === t}
                          onChange={() => {
                            setPref(t);
                            setTierPreference(t);
                          }}
                        />
                        <span>
                          <span className="font-medium">
                            {t === "auto" ? "Choose for this device" : TIERS[t].label}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {t === "auto"
                              ? `Using ${tier ? TIERS[tier].label : "none"} here.`
                              : `${TIERS[t].blurb} ${TIERS[t].sizeMB} MB, first time only.`}
                          </span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
            </CardBody>
          </Card>
        </div>
      ) : null}

      {phase === "reading" ? (
        <Card>
          <CardBody
            className="flex flex-col items-center gap-3 py-12 text-center"
            role="status"
            aria-live="polite"
          >
            <ScanLine className="size-10 animate-pulse text-primary-text" aria-hidden="true" />
            <h2 className="text-lg font-semibold">{trl("Reading on this device")}</h2>
            <p className="text-sm text-muted-foreground">
              {engineNote || progress?.note || "Working"}
              {progress && progress.pages > 1 ? ` (page ${progress.page} of ${progress.pages})` : ""}
            </p>
            <p className="max-w-md text-xs text-muted-foreground">
              {trl("The first reading downloads the reader from this server and keeps it on your device. After that it works without a connection.")}
            </p>
          </CardBody>
        </Card>
      ) : null}

      {(phase === "review" || phase === "saving") && understood && draft ? (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">{trl("This looks like")}</span>
              <div role="radiogroup" aria-label={trl("Kind of document")} className="flex flex-wrap gap-1.5">
                {KIND_CHOICES.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={kind === k}
                    onClick={() => outcome && void analyse(outcome.doc, k)}
                    className={cn(
                      "min-h-9 cursor-pointer rounded-full border px-3 text-sm",
                      kind === k
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border hover:bg-accent",
                    )}
                  >
                    {DOC_KIND_LABEL[k]}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {override
                ? "You chose this type."
                : `Because: ${understood.classification.reasons.slice(0, 3).join(", ") || "nothing stood out"}.`}
              {outcome
                ? ` Read ${outcome.pages} page${outcome.pages === 1 ? "" : "s"} ${outcome.method === "pdf-text" ? "from the text in the file" : "on this device"}${outcome.ms ? ` in ${(outcome.ms / 1000).toFixed(1)} s` : ""}.${outcome.totalPages > outcome.pages ? ` The file has ${outcome.totalPages} pages and only the first ${outcome.pages} were read, so rows on the rest are missing.` : ""}`
                : ""}
            </p>
          </Card>

          {tally ? <TallyNote status={tally.status} message={tally.message} /> : null}
          {understood.warnings.length > 0 ? (
            <ul className="space-y-1.5" aria-label={trl("Things to check")}>
              {understood.warnings.map((w) => (
                <li
                  key={w}
                  className="flex items-start gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning"
                >
                  <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {w}
                </li>
              ))}
            </ul>
          ) : null}

          <SidePanel
            title={trl("Check and save")}
            description={`${DOC_KIND_LABEL[kind]}. Change anything that is wrong.`}
          >
            <DraftForm draft={draft} onChange={setDraft} currency={currency} suggest={suggest} />
            {files.length > 0 && draft.type !== "file" ? (
              <label
                htmlFor="scan-keep"
                className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 text-sm"
              >
                <Checkbox
                  id="scan-keep"
                  checked={keep}
                  onCheckedChange={(c) => setKeep(c === true)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">
                    Keep the {files[0]?.type === "application/pdf" ? "file" : "photo"} with the record
                  </span>
                  <span className="block text-muted-foreground">
                    {trl("Stored encrypted with your records. Off by default: nothing leaves this device unless you tick it.")}
                  </span>
                </span>
              </label>
            ) : null}
            <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
              <Button variant="primary" loading={phase === "saving"} onClick={() => void save()}>
                {trl("Confirm and save")}
              </Button>
              <Button variant="ghost" onClick={reset}>
                {trl("Cancel")}
              </Button>
            </div>
          </SidePanel>

          <div className="grid gap-4 xl:grid-cols-2">
            {previewUrl ? (
              <Card className="overflow-hidden">
                <CardHeader
                  title={trl("Your photo")}
                  description={trl("Boxes mark what was read. Amber ones were hard to read.")}
                />
                <div className="relative mx-4 mb-4 overflow-hidden rounded-md border border-border bg-muted">
                  <img
                    src={previewUrl}
                    alt={trl("The document you scanned")}
                    className="block max-h-[70vh] w-full object-contain"
                  />
                  {outcome &&
                  outcome.method === "reader" &&
                  outcome.doc.width > 0 &&
                  outcome.rotated === 0 &&
                  files.length === 1 ? (
                    <svg
                      viewBox={`0 0 ${outcome.doc.width} ${outcome.doc.height}`}
                      preserveAspectRatio="xMidYMid meet"
                      className="pointer-events-none absolute inset-0 size-full"
                      aria-hidden="true"
                    >
                      {outcome.doc.lines.map((l) => (
                        <rect
                          key={l.index}
                          x={l.box.x}
                          y={l.box.y}
                          width={l.box.w}
                          height={l.box.h}
                          fill="none"
                          strokeWidth={highlight === l.index ? 5 : 2}
                          stroke={l.confidence < 0.7 ? "var(--warning)" : "var(--success)"}
                          opacity={highlight === null || highlight === l.index ? 0.9 : 0.25}
                        />
                      ))}
                    </svg>
                  ) : null}
                </div>
              </Card>
            ) : null}
            <Card>
              <CardHeader title={trl("What was read")} description={trl("Tap a line to find it on the photo.")} />
              <CardBody>
                <ol className="max-h-[60vh] space-y-0.5 overflow-y-auto text-sm" aria-label={trl("Lines read")}>
                  {(outcome?.doc.lines ?? []).slice(0, 200).map((l) => (
                    <li key={l.index}>
                      <button
                        type="button"
                        onClick={() => setHighlight(highlight === l.index ? null : l.index)}
                        className={cn(
                          "flex w-full cursor-pointer items-start justify-between gap-2 rounded px-2 py-1 text-left hover:bg-accent",
                          highlight === l.index && "bg-primary-soft",
                        )}
                      >
                        <span className="min-w-0 break-words">{l.text}</span>
                        {l.confidence < 0.7 ? <Badge tone="warning">{trl("unsure")}</Badge> : null}
                      </button>
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>
          </div>
        </div>
      ) : null}

      {phase === "done" && applied ? (
        <Card>
          <CardBody className="flex flex-col items-center gap-3 py-12 text-center" role="status">
            <CheckCircle2 className="size-10 text-success" aria-hidden="true" />
            <h2 className="text-xl font-semibold">{trl("Saved")}</h2>
            <p className="max-w-lg text-muted-foreground">{applied.summary}</p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {applied.links.map((l) => (
                <Button key={l.to} asChild variant="secondary">
                  <Link to={l.to}>{l.label}</Link>
                </Button>
              ))}
              <Button variant="primary" onClick={reset}>
                {trl("Scan another")}
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}
    </>
  );
}
