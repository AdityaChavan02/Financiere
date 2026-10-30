import { Info } from "lucide-react";
import { Link } from "react-router";
import { type DataQualityInfo, qualityNotes } from "@/lib/data-quality";

/** Why a total on this screen may be quietly wrong. Shown only when there is a reason, and each reason says where to fix it. */
export function DataQualityNote({ quality, asOf }: { quality: DataQualityInfo | undefined; asOf: string }) {
  const notes = qualityNotes(quality, asOf);
  if (notes.length === 0) return null;
  return (
    <section
      aria-label="How far to trust these figures"
      className="mb-4 rounded-xl border border-border bg-muted p-3 text-sm"
      data-testid="data-quality-note"
    >
      <ul className="flex flex-col gap-2">
        {notes.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 flex-1">{n.text}</span>
            <Link to={n.to} className="font-medium text-primary-text underline-offset-2 hover:underline">
              {n.action}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
