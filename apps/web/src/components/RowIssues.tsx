import { type ChosenFix, type RowIssue } from "@financer/core";
import { useState } from "react";
import { Button } from "@/components/ui/button";

import { trl } from "@/lib/i18n";
const FIX_LABEL: Record<string, string> = {
  "skip-row": "Skip this row",
  "use-previous-date": "Use the date of the row above",
  "use-next-date": "Use the date of the row below",
  "merge-into-previous-narration": "Add this text to the row above",
};

/** One row that cannot be read as it stands, with the choices the person has for it (skip, borrow a date, type it). */
function IssueRow({ issue, onChoose }: { issue: RowIssue; onChoose: (fix: ChosenFix) => void }) {
  const [typed, setTyped] = useState("");
  const enter = issue.options.find((o) => o.action === "enter-value");
  return (
    <li className="space-y-2 rounded-md border border-border bg-card px-3 py-2">
      <p>
        <span className="font-medium">Line {issue.line}:</span> <span className="text-muted-foreground">{issue.text}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {issue.options
          .filter((o) => o.action !== "enter-value")
          .map((o) => (
            <Button
              key={o.action}
              size="sm"
              variant="secondary"
              onClick={() => onChoose({ line: issue.line, action: o.action } as ChosenFix)}
            >
              {FIX_LABEL[o.action] ?? o.action}
            </Button>
          ))}
        {enter && enter.action === "enter-value" ? (
          <span className="flex items-center gap-2">
            <input
              aria-label={`Type the ${enter.field} for line ${issue.line}`}
              className="h-8 w-36 rounded-md border border-input bg-background px-2 text-sm"
              placeholder={enter.field === "date" ? "DD/MM/YYYY" : "Amount"}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={typed.trim() === ""}
              onClick={() => onChoose({ line: issue.line, action: "enter-value", field: enter.field, value: typed.trim() })}
            >
              Use this {enter.field}
            </Button>
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** The rows that cannot be read as they stand, each with its choices. Renders nothing when there is nothing to settle. */
export function RowIssuesPanel({ issues, onChoose }: { issues: readonly RowIssue[]; onChoose: (fix: ChosenFix) => void }) {
  const blocking = issues.filter((i) => i.blocking);
  if (blocking.length === 0) return null;
  return (
    <div className="space-y-2 rounded-md border border-border p-3 text-sm" role="group" aria-label={trl("Rows to settle")}>
      <p className="font-medium">
        {blocking.length} row{blocking.length === 1 ? "" : "s"} need{blocking.length === 1 ? "s" : ""} a decision before importing
      </p>
      <ul className="space-y-2">
        {blocking.slice(0, 20).map((issue) => (
          <IssueRow key={`${issue.line}-${issue.kind}`} issue={issue} onChoose={onChoose} />
        ))}
      </ul>
      {blocking.length > 20 ? <p className="text-muted-foreground">{trl("The first 20 are shown. Settle these and the next ones appear.")}</p> : null}
    </div>
  );
}
