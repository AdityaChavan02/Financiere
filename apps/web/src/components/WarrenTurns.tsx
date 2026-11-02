import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Sparkles, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { trl } from "@/lib/i18n";
import { useMe } from "@/lib/queries";
import { describeInput, isMoneyAction } from "@/lib/voice";
import { LOOKED, stepLabel, useWarren } from "@/lib/warren";
import { cn } from "@/lib/utils";

const STARTERS = [
  "How much can I spend this month?",
  "What bills are due this week?",
  "How are my budgets doing?",
  "Which goal needs more effort?",
  "When could I be financially independent?",
  "How much did I spend on groceries?",
];

/** What to offer next, from what was just looked at. */
function followUps(looked: string[], proposals: number): string[] {
  if (proposals > 0) return ["What is my net worth?", "How much can I spend this month?"];
  const has = (a: string) => looked.includes(a);
  if (has("home.overview")) return ["How are my budgets doing?", "What does my plan say?"];
  if (has("budget.status")) return ["How much can I spend this month?", "What bills are due this week?"];
  if (has("pot.list") || has("goal.list")) return ["What does my plan say?", "What bills are due this week?"];
  if (has("plan.get")) return ["Which goal needs more effort?", "What is my net worth?"];
  if (has("report.dashboard")) return ["What does my plan say?", "How much can I spend this month?"];
  return STARTERS.slice(0, 2);
}

/**
 * The conversation with Warren: what was asked, the steps being taken as they happen, the answer, and the cards that wait
 * for a tap. The words come from the one shared conversation, so the pill, the panel and the page always agree.
 */
export function WarrenTurns({ showStarters = true }: { showStarters?: boolean }) {
  const qc = useQueryClient();
  const w = useWarren(qc);
  const currency = useMe().data?.household.currency ?? "INR";
  const end = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on new content
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [w.turns.length, w.steps.length, w.busy]);

  const decide = async (runId: string, verb: "confirm" | "reject") => {
    const r = await w.decide(runId, verb);
    if (verb === "confirm") {
      if (r.ok) toast.success("Done");
      else toast.error(r.error ?? "That did not go through");
    }
  };

  return (
    <div
      className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
      role="log"
      aria-live="polite"
      aria-label={trl("Messages")}
    >
      {w.turns.length === 0 && showStarters ? (
        <div className="mx-auto w-full max-w-3xl py-8">
          <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-primary-soft text-primary-text">
            <Sparkles className="size-5" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-center text-lg font-semibold">{trl("What would you like to know?")}</h2>
          <p className="mx-auto mt-1 max-w-md text-center text-sm text-muted-foreground">
            {trl("Try one of these, or type your own.")}
          </p>
          <div className="mx-auto mt-4 grid max-w-xl gap-2 sm:grid-cols-2">
            {STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void w.ask(s)}
                className="min-h-12 cursor-pointer rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-accent"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {w.turns.map((t, i) =>
        t.role === "user" ? (
          <div key={`u-${i}-${t.text.slice(0, 8)}`} className="mx-auto flex w-full max-w-3xl justify-end">
            <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground">
              {t.text}
            </p>
          </div>
        ) : (
          <div
            key={`a-${i}-${t.text.slice(0, 8)}`}
            className="mx-auto flex w-full max-w-3xl gap-3"
            data-turn="assistant"
          >
            <span className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-text">
              <Sparkles className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 max-w-[90%] space-y-2">
              <p className={cn("whitespace-pre-line text-sm leading-relaxed", t.failed && "text-danger")}>
                {t.text}
              </p>

              {(t.proposals?.filter((p) => !t.resolved?.[p.runId]).length ?? 0) > 1 ? (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      t.proposals
                        ?.filter((p) => !t.resolved?.[p.runId])
                        .forEach((p) => void decide(p.runId, "confirm"))
                    }
                  >
                    {trl("Confirm all")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      t.proposals
                        ?.filter((p) => !t.resolved?.[p.runId])
                        .forEach((p) => void decide(p.runId, "reject"))
                    }
                  >
                    {trl("Not now for all")}
                  </Button>
                </div>
              ) : null}
              {t.proposals?.map((p) => {
                const state = t.resolved?.[p.runId];
                return (
                  <div
                    key={p.runId}
                    data-proposal={p.action}
                    data-testid="voice-proposal"
                    className="rounded-lg border border-border bg-card p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium">{p.description || p.action}</p>
                      <Badge tone={p.riskClass === "high" ? "danger" : "warning"}>
                        {trl("Needs your yes")}
                      </Badge>
                    </div>
                    {isMoneyAction(p.action) ? (
                      <p className="mt-0.5 text-xs text-warning">
                        {trl("This changes your money, so it waits for your tap.")}
                      </p>
                    ) : null}
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      {describeInput(p.input, currency).map((r) => (
                        <div key={r.label} className="contents">
                          <dt className="text-muted-foreground">{r.label}</dt>
                          <dd className="break-words">{r.value}</dd>
                        </div>
                      ))}
                    </dl>
                    {state ? (
                      <p
                        className={cn(
                          "mt-3 flex items-center gap-1.5 text-sm font-medium",
                          state === "confirmed"
                            ? "text-success"
                            : state === "failed"
                              ? "text-danger"
                              : "text-muted-foreground",
                        )}
                      >
                        {state === "confirmed" ? (
                          <>
                            <Check className="size-4" aria-hidden="true" /> Done
                          </>
                        ) : state === "rejected" ? (
                          <>
                            <X className="size-4" aria-hidden="true" /> Not done
                          </>
                        ) : (
                          "That did not go through. It may have expired; ask again."
                        )}
                      </p>
                    ) : (
                      <div className="mt-3 flex gap-2">
                        <Button size="sm" variant="primary" onClick={() => void decide(p.runId, "confirm")}>
                          <Check aria-hidden="true" /> Confirm
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => void decide(p.runId, "reject")}>
                          {trl("Not now")}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}

              {t.looked && t.looked.length > 0 ? (
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{trl("Looked at:")}</span>
                  {[...new Set(t.looked.map((l) => LOOKED[l] ?? l))].map((l) => (
                    <span key={l} className="rounded-full border border-border px-2 py-0.5">
                      {l}
                    </span>
                  ))}
                </p>
              ) : null}

              {i === w.turns.length - 1 && t.choices && t.choices.length > 0 && !w.busy ? (
                <div className="flex flex-wrap gap-2 pt-1" role="group" aria-label={trl("Did you mean")}>
                  {t.choices.map((c) => (
                    <Button
                      key={c.intent}
                      size="sm"
                      variant="secondary"
                      onClick={() => void w.ask(t.asked ?? "", { forceIntent: c.intent })}
                    >
                      {c.label}
                    </Button>
                  ))}
                </div>
              ) : null}

              {i === w.turns.length - 1 && !t.failed && !w.busy ? (
                <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label={trl("Ask next")}>
                  {followUps(t.looked ?? [], t.proposals?.length ?? 0).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => void w.ask(f)}
                      className="min-h-8 cursor-pointer rounded-full border border-border px-3 text-xs hover:bg-accent"
                    >
                      {f}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ),
      )}

      {w.busy ? (
        <div
          className="mx-auto w-full max-w-3xl space-y-1 text-sm text-muted-foreground"
          role="status"
          data-testid="warren-steps"
        >
          <p className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            {w.steps.length === 0 ? "Working on it" : "Working on it, step by step"}
          </p>
          <ol className="space-y-0.5 pl-6">
            {w.steps.map((s) => (
              <li
                key={s.id}
                className={cn("flex items-center gap-2 text-xs", s.state === "failed" && "text-danger")}
              >
                {s.state === "doing" ? (
                  <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : s.state === "failed" ? (
                  <X className="size-3" aria-hidden="true" />
                ) : (
                  <Check className="size-3 text-success" aria-hidden="true" />
                )}
                {stepLabel(s.action, s.state)}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div ref={end} />
    </div>
  );
}
