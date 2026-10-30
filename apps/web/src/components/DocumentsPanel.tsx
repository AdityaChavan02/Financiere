import { Download, FileText, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api, download } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, useDocuments, useFamilyMutation } from "@/lib/queries";
import type { DocumentItem } from "@/lib/types";

import { trl } from "@/lib/i18n";
const TYPES = [
  ["identity", "Identity (PAN, passport, licence…)"],
  ["statement", "Bank statement"],
  ["invoice", "Invoice or bill"],
  ["insurance", "Insurance"],
  ["tax", "Tax"],
  ["agreement", "Agreement"],
  ["medical", "Medical"],
  ["education", "Education"],
  ["other", "Other"],
] as const;

const typeLabel = (t: string) => TYPES.find(([v]) => v === t)?.[1].split(" (")[0] ?? t;

function size(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Documents for one person (personId given) or the whole household. Upload, download, delete. */
export function DocumentsPanel({
  personId,
  propertyId,
  accountId,
  defaultType,
}: {
  personId?: string;
  propertyId?: string;
  accountId?: string;
  defaultType?: string;
}) {
  const docs = useDocuments(personId, { propertyId, accountId });
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<DocumentItem | null>(null);
  // a delete is kept for 30 days on the server, so the message offers to put the document back
  const restore = useFamilyMutation(
    (undoId: string) => api("/api/documents/undo-delete", { method: "POST", body: { undoId } }),
    "Put back",
  );
  const remove = useFamilyMutation((id: string) =>
    api<{ undoId: string | null }>(`/api/documents/${id}`, { method: "DELETE" }),
  );
  const list = docs.data ?? [];

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <Button variant="secondary" onClick={() => setUploading(true)}>
          <Upload aria-hidden="true" /> Add document
        </Button>
      </div>
      {docs.isPending ? (
        <Skeleton className="h-24" />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<FileText />}
          title={trl("No documents yet")}
          description={trl("Store IDs, statements, policies and bills here. Files are encrypted on your server.")}
        />
      ) : (
        <ul className="divide-y divide-border">
          {list.map((d) => {
            const soon = d.expiryOn ? (new Date(d.expiryOn).getTime() - Date.now()) / 86_400_000 : null;
            return (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{d.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Badge>{typeLabel(d.docType)}</Badge>
                    <span>{size(d.sizeBytes)}</span>
                    <span>Added {dateLabel(d.createdAt.slice(0, 10))}</span>
                    {d.expiryOn ? (
                      <Badge
                        tone={
                          soon !== null && soon < 0
                            ? "danger"
                            : soon !== null && soon < 60
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {soon !== null && soon < 0 ? "Expired " : "Expires "}
                        {dateLabel(d.expiryOn)}
                      </Badge>
                    ) : null}
                  </span>
                </span>
                <span className="flex shrink-0 gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Download ${d.title}`}
                    onClick={() =>
                      void download(`/api/documents/${d.id}/download`, d.title).catch((e) =>
                        toast.error(errorMessage(e)),
                      )
                    }
                  >
                    <Download />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Delete ${d.title}`}
                    onClick={() => setDeleting(d)}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={uploading} onOpenChange={setUploading}>
        <DialogContent
          title={trl("Add a document")}
          description={trl("PDF, photo, Word or Excel, up to 25 MB.")}
          side="right"
        >
          <UploadForm
            personId={personId}
            propertyId={propertyId}
            accountId={accountId}
            defaultType={defaultType}
            onDone={() => setUploading(false)}
          />
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.title ?? ""}”?`}
        description={trl("It is removed from your documents. You can put it back from the message that appears, for 30 days.")}
        confirmLabel="Delete document"
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: (r) => {
              setDeleting(null);
              toast.success("Document deleted", {
                duration: 12_000,
                action: r.undoId ? { label: "Undo", onClick: () => restore.mutate(r.undoId as string) } : undefined,
              });
            },
          })
        }
      />
    </div>
  );
}

function UploadForm({
  personId,
  propertyId,
  accountId,
  defaultType,
  onDone,
}: {
  personId?: string;
  propertyId?: string;
  accountId?: string;
  defaultType?: string;
  onDone: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<string>(defaultType ?? (personId ? "identity" : "other"));
  const [expiryOn, setExpiryOn] = useState("");
  const [error, setError] = useState<string | undefined>();
  const save = useFamilyMutation(async () => {
    if (!files.length) throw new Error("Choose at least one file");
    const failed: File[] = [];
    for (const file of files) {
      const form = new FormData();
      form.append(
        "title",
        files.length === 1 && title.trim() ? title.trim() : file.name.replace(/\.[^.]+$/, ""),
      );
      form.append("docType", docType);
      if (personId) form.append("personId", personId);
      if (propertyId) form.append("propertyId", propertyId);
      if (accountId) form.append("accountId", accountId);
      if (expiryOn) form.append("expiryOn", expiryOn);
      form.append("file", file);
      const res = await fetch("/api/documents", {
        method: "POST",
        body: form,
        headers: { "X-Financer-CSRF": "1" },
        credentials: "same-origin",
      });
      if (!res.ok) failed.push(file);
    }
    return { failed };
  }, "Upload batch processed");

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!files.length) return setError("Choose at least one file to upload");
        setError(undefined);
        save.mutate(undefined, {
          onSuccess: ({ failed }) => {
            if (failed.length) {
              setFiles(failed);
              setError(
                `${failed.length} file${failed.length === 1 ? "" : "s"} failed. The successful files were saved; retry only the remaining files.`,
              );
            } else onDone();
          },
          onError: (err) => setError(errorMessage(err)),
        });
      }}
    >
      <Field label={trl("File")} required error={error}>
        {(p) => (
          <div>
            <input
              {...p}
              ref={input}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.docx,.xlsx"
              className="block w-full text-sm file:mr-3 file:min-h-9 file:cursor-pointer file:rounded-md file:border file:border-input file:bg-card file:px-3 file:text-sm file:font-medium"
              onChange={(e) => {
                const selected = Array.from(e.target.files ?? []);
                if (selected.length > 10) {
                  setError("Choose up to 10 files per batch. Add more in another batch.");
                  setFiles([]);
                  return;
                }
                setFiles(selected);
                if (selected.length === 1 && !title)
                  setTitle(selected[0]?.name.replace(/\.[^.]+$/, "") ?? "");
                e.target.value = "";
              }}
            />
            <p className="mt-2 text-xs text-muted-foreground">
              {trl("Select up to 10 supported documents per batch. Files are uploaded one at a time; current server limit is 25 MB per file.")}
            </p>
            {files.length ? (
              <ul className="mt-2 list-inside list-disc text-xs text-muted-foreground">
                {files.map((f) => (
                  <li key={`${f.name}-${f.lastModified}`}>
                    {f.name} · {(f.size / (1024 * 1024)).toFixed(1)} MB
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </Field>
      <Field label={trl("Title")} required>
        {(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />}
      </Field>
      <Field label={trl("Type")}>
        {(p) => (
          <Select
            {...p}
            value={docType}
            onValueChange={setDocType}
            options={TYPES.map(([value, label]) => ({ value, label }))}
          />
        )}
      </Field>
      <Field label={trl("Expiry date")} help="Optional. We will flag it before it runs out.">
        {(p) => <Input {...p} type="date" value={expiryOn} onChange={(e) => setExpiryOn(e.target.value)} />}
      </Field>
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Upload")}
        </Button>
      </div>
    </form>
  );
}
