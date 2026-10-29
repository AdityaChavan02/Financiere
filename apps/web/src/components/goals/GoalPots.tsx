import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EntityFormDialog, type FieldDef } from "@/components/ledger/EntityForm";
import { MoneyText } from "@/components/money";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage } from "@/lib/queries";
import { useTerms } from "@/lib/terms";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
export interface PotView {
  id: string;
  goalId: string;
  goalName: string;
  currency: string;
  name: string;
  targetMinor: string;
  targetDate: string | null;
  color: string;
  notes: string;
  savedMinor: string;
  state: "done" | "on_track" | "behind" | "overdue" | "no_date" | "not_started";
  percent: number;
  remainingMinor: string;
  daysLeft: number | null;
  neededPerMonthMinor: string | null;
  pacePerMonthMinor: string;
  extraPerMonthMinor: string;
}

interface GoalPotsData {
  goalTargetMinor: string;
  currency: string;
  pots: PotView[];
  summary: { potTargetsMinor: string; potSavedMinor: string; unplannedMinor: string };
}

export const POT_STATE: Record<
  PotView["state"],
  { text: string; tone: "success" | "warning" | "danger" | "neutral" }
> = {
  done: { text: "Done", tone: "success" },
  on_track: { text: "On track", tone: "success" },
  behind: { text: "Needs more", tone: "warning" },
  overdue: { text: "Past its date", tone: "danger" },
  no_date: { text: "No date", tone: "neutral" },
  not_started: { text: "Not started", tone: "neutral" },
};

const FIELDS: FieldDef[] = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "targetMinor", label: "How much", type: "money", required: true },
  {
    key: "targetDate",
    label: "By when",
    type: "date",
    help: "We work out what to put in each month from this.",
  },
  { key: "notes", label: "Notes", type: "textarea", more: true },
];
const MOVE: FieldDef[] = [
  { key: "amountMinor", label: "Amount", type: "money", required: true },
  { key: "onDate", label: "Date", type: "date" },
  { key: "note", label: "Note", type: "text" },
];

/** A goal broken into smaller targets, each with its own date, so you can see where more effort is needed. */
export function GoalPots({
  goalId,
  currency,
  canWrite,
}: {
  goalId: string;
  currency: string;
  canWrite: boolean;
}) {
  const t = useTerms();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<PotView | "new" | null>(null);
  const [move, setMove] = useState<{ pot: PotView; sign: 1 | -1 } | null>(null);
  const [deleting, setDeleting] = useState<PotView | null>(null);
  const q = useQuery({
    queryKey: ["goal-pots", goalId],
    queryFn: () => api<GoalPotsData>(`/api/goals/${goalId}/pots`),
  });
  const refresh = () =>
    Promise.all(["goal-pots", "pots", "plan", "home"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/api/goals/${goalId}/pots`, { method: "POST", body }),
    onSuccess: refresh,
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/api/goal-pots/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const entry = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/api/goal-pots/${id}/entries`, { method: "POST", body }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/goal-pots/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const pots = q.data?.pots ?? [];
  const needing = pots.filter((p) => p.state === "behind" || p.state === "overdue").length;

  return (
    <div className="mt-4 border-t border-border pt-3" data-section="goal-pots">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-sm font-medium"
      >
        <span className="flex items-center gap-1.5">
          <ChevronRight
            className={cn("size-4 transition-transform", open && "rotate-90")}
            aria-hidden="true"
          />
          {t.pots} inside this goal
          <span className="font-normal text-muted-foreground">
            {pots.length === 0
              ? "none yet"
              : `${pots.length}${needing > 0 ? `, ${needing} need${needing === 1 ? "s" : ""} more` : ""}`}
          </span>
        </span>
      </button>

      {open ? (
        <div className="mt-3 space-y-3">
          {pots.length > 0 && q.data ? (
            <p className="text-xs text-muted-foreground">
              {t.pots} add up to{" "}
              <MoneyText minor={q.data.summary.potTargetsMinor} currency={currency} tone="plain" /> of the
              goal's <MoneyText minor={q.data.goalTargetMinor} currency={currency} tone="plain" />
              {BigInt(q.data.summary.unplannedMinor) > 0n ? (
                <>
                  ; <MoneyText minor={q.data.summary.unplannedMinor} currency={currency} tone="plain" /> is
                  not yet divided.
                </>
              ) : BigInt(q.data.summary.unplannedMinor) < 0n ? (
                <>; they ask for more than the goal does.</>
              ) : (
                "."
              )}
            </p>
          ) : null}

          <ul className="space-y-3">
            {pots.map((p) => {
              const st = POT_STATE[p.state];
              return (
                <li key={p.id} data-entity="pot" className="rounded-md border border-border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ background: p.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{p.name}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {p.targetDate ? `By ${dateLabel(p.targetDate)}` : "No date"}
                        {p.daysLeft !== null && p.daysLeft > 0 ? ` · ${p.daysLeft} days left` : ""}
                      </p>
                    </div>
                    <Badge tone={st.tone}>{st.text}</Badge>
                  </div>
                  <div
                    className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
                    role="img"
                    aria-label={`${p.name}: ${p.percent.toFixed(0)}% saved`}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(p.percent, p.percent > 0 ? 2 : 0)}%`, background: p.color }}
                    />
                  </div>
                  <p className="tnum mt-1.5 text-xs text-muted-foreground">
                    <MoneyText minor={p.savedMinor} currency={p.currency} tone="plain" /> of{" "}
                    <MoneyText minor={p.targetMinor} currency={p.currency} tone="plain" />
                    {p.neededPerMonthMinor && p.state !== "done" ? (
                      <>
                        {" "}
                        · needs <MoneyText minor={p.neededPerMonthMinor} currency={p.currency} tone="plain" />{" "}
                        a month
                      </>
                    ) : null}
                  </p>
                  {p.state === "behind" || p.state === "overdue" ? (
                    <p className="mt-1 text-xs font-medium text-warning">
                      Put in{" "}
                      <MoneyText
                        minor={p.extraPerMonthMinor}
                        currency={p.currency}
                        tone="plain"
                        className="text-warning"
                      />{" "}
                      {p.state === "overdue" ? "to finish it" : "more each month to stay on time"}.
                    </p>
                  ) : null}
                  {canWrite ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <Button size="sm" variant="secondary" onClick={() => setMove({ pot: p, sign: 1 })}>
                        {trl("Add money")}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setMove({ pot: p, sign: -1 })}>
                        {trl("Take out")}
                      </Button>
                      <span className="ml-auto flex">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Edit ${p.name}`}
                          onClick={() => setEditing(p)}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Delete ${p.name}`}
                          onClick={() => setDeleting(p)}
                        >
                          <Trash2 />
                        </Button>
                      </span>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {canWrite ? (
            <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" /> Add a {t.potLower}
            </Button>
          ) : null}
        </div>
      ) : null}

      <EntityFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? `Add a ${t.potLower}` : `Edit ${t.potLower}`}
        description={`A smaller target inside this goal, with its own date.`}
        fields={FIELDS}
        initial={editing && editing !== "new" ? (editing as unknown as Record<string, unknown>) : {}}
        currency={currency}
        onSave={async (body) => {
          if (editing && editing !== "new") await patch.mutateAsync({ id: editing.id, body });
          else await create.mutateAsync(body);
          setOpen(true);
          toast.success("Saved");
        }}
      />
      <EntityFormDialog
        open={move !== null}
        onOpenChange={(o) => !o && setMove(null)}
        title={move ? `${move.sign === 1 ? "Add money to" : "Take money out of"} ${move.pot.name}` : ""}
        fields={MOVE}
        initial={{ onDate: new Date().toLocaleDateString("en-CA") }}
        currency={currency}
        onSave={async (body) => {
          if (!move) return;
          const amount = BigInt(String(body.amountMinor ?? "0")) * BigInt(move.sign);
          await entry.mutateAsync({
            id: move.pot.id,
            body: { ...body, amountMinor: amount.toString(), onDate: body.onDate ?? undefined },
          });
          toast.success("Updated");
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? `this ${t.potLower}`}?`}
        description={trl("Its record of money is removed. The goal itself is not affected.")}
        confirmLabel={`Delete ${t.potLower}`}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}
