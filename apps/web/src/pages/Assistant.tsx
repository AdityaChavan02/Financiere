import { DEFAULT_CURRENCY, formatLocale } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, AudioLines, Check, Loader2, Plus, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { ApiError, api } from "@/lib/api";
import { errorMessage, invalidateMoney } from "@/lib/queries";
import { cn } from "@/lib/utils";

interface Proposal {
  runId: string;
  action: string;
  description: string;
  riskClass: string;
  input: Record<string, unknown>;
}
interface Turn {
  role: "user" | "assistant";
  text: string;
  proposals?: Proposal[];
  looked?: string[];
  failed?: boolean;
  resolved?: Record<string, "confirmed" | "rejected" | "failed">;
}

const LOOKED: Record<string, string> = {
  "home.overview": "This month's overview",
  "report.dashboard": "Net worth and trends",
  "budget.status": "Budgets",
  "category.list": "Categories",
  "goal.list": "Goals",
  "pot.list": "Pots",
  "plan.get": "Your plan",
  "transaction.search": "Transactions",
  "account.list": "Accounts",
  "bills.upcoming": "Bills",
  "bills.summary": "Bills",
  "insight.list": "Insights",
  "search.semantic": "Search by meaning",
};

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

const FIELD_LABEL: Record<string, string> = {
  accountId: "Account",
  postedOn: "Date",
  amountMinor: "Amount",
  payee: "Payee",
  memo: "Note",
  categoryId: "Category",
  name: "Name",
  targetMinor: "Target",
  targetDate: "By",
};

function readable(input: Record<string, unknown>): { label: string; value: string }[] {
  return Object.entries(input)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => {
      let value = String(v);
      if (/Minor$/.test(k) && /^-?\d+$/.test(value)) {
        const n = Number(BigInt(value)) / 100;
        value = `${n < 0 ? "Out " : ""}${Math.abs(n).toLocaleString(formatLocale(DEFAULT_CURRENCY), { minimumFractionDigits: 2 })}`;
      }
      return { label: FIELD_LABEL[k] ?? k.replace(/([A-Z])/g, " $1").toLowerCase(), value };
    })
    .filter((r) => !/Id$/i.test(r.label) || r.label === "Account");
}

export function AssistantPage({
  compact = false,
  onClose,
}: {
  compact?: boolean;
  onClose?: () => void;
} = {}) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [draft, setDraft] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const sentFromLink = useRef(false);

  const status = useQuery({
    queryKey: ["agent-status"],
    queryFn: () =>
      api<{ configured: boolean; enabled?: boolean; builtIn: boolean; model: string }>("/api/agent/status"),
    staleTime: 5 * 60_000,
  });
  const recent = useQuery({
    queryKey: ["agent-conversations"],
    queryFn: () =>
      api<{ conversations: { id: string; title: string; updatedAt: string }[] }>("/api/agent/conversations"),
  });

  const send = useMutation({
    mutationFn: (message: string) =>
      api<{
        conversationId: string;
        reply: string;
        proposals: Proposal[];
        actions: { action: string; status: string }[];
      }>("/api/agent/messages", { method: "POST", body: { message, conversationId } }),
    onSuccess: (r) => {
      setConversationId(r.conversationId);
      const looked = [...new Set(r.actions.filter((a) => a.status === "succeeded").map((a) => a.action))];
      setTurns((t) => [
        ...t,
        {
          role: "assistant",
          text: r.reply || "I did not have anything to add.",
          proposals: r.proposals,
          looked,
        },
      ]);
      void qc.invalidateQueries({ queryKey: ["agent-conversations"] });
    },
    onError: (e) =>
      setTurns((t) => [
        ...t,
        {
          role: "assistant",
          failed: true,
          text:
            e instanceof ApiError && e.status === 429
              ? "That is a lot of questions at once. Give it a moment and try again."
              : `I could not answer that: ${errorMessage(e)}`,
        },
      ]),
  });

  const ask = (text: string) => {
    const t = text.trim();
    if (!t || send.isPending) return;
    setTurns((x) => [...x, { role: "user", text: t }]);
    setDraft("");
    send.mutate(t);
  };

  // a question can arrive in the link, from an insight
  const linked = params.get("ask");
  // biome-ignore lint/correctness/useExhaustiveDependencies: send once per arrival
  useEffect(() => {
    if (linked && !sentFromLink.current) {
      sentFromLink.current = true;
      ask(linked);
      setParams({}, { replace: true });
    }
  }, [linked]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on new content
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns.length, send.isPending]);

  const decide = useMutation({
    mutationFn: ({ runId, verb }: { runId: string; verb: "confirm" | "reject" }) =>
      api(`/api/actions/runs/${runId}/${verb}`, { method: "POST" }),
    onSuccess: async (_r, v) => {
      setTurns((all) =>
        all.map((t) =>
          t.proposals?.some((p) => p.runId === v.runId)
            ? {
                ...t,
                resolved: {
                  ...(t.resolved ?? {}),
                  [v.runId]: v.verb === "confirm" ? "confirmed" : "rejected",
                },
              }
            : t,
        ),
      );
      if (v.verb === "confirm") {
        await invalidateMoney(qc);
        toast.success("Done");
      }
    },
    onError: (e, v) => {
      setTurns((all) =>
        all.map((t) =>
          t.proposals?.some((p) => p.runId === v.runId)
            ? { ...t, resolved: { ...(t.resolved ?? {}), [v.runId]: "failed" } }
            : t,
        ),
      );
      toast.error(errorMessage(e));
    },
  });

  async function openConversation(id: string) {
    try {
      const r = await api<{ messages: { role: "user" | "assistant"; content: string }[] }>(
        `/api/agent/conversations/${id}`,
      );
      setConversationId(id);
      setTurns(r.messages.map((m) => ({ role: m.role, text: m.content })));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const empty = turns.length === 0;

  return (
    <div
      className={
        compact ? "flex h-full min-h-0 flex-col" : "flex h-[calc(100dvh-8rem)] min-h-[32rem] flex-col"
      }
    >
      {!compact ? (
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Assistant</h1>
            <p className="text-sm text-muted-foreground">
              Ask about your money. Changes always wait for your confirmation.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <details className="relative">
              <summary className="flex min-h-10 cursor-pointer list-none items-center rounded-md border border-border px-3 text-sm hover:bg-accent">
                Notes
              </summary>
              <div className="absolute right-0 top-11 z-20 w-72 space-y-3 rounded-lg border border-border bg-card p-4 shadow-pop">
                <p className="text-sm font-medium">Safe by design</p>
                <p className="text-sm text-muted-foreground">
                  The assistant can look things up. Anything that changes your records waits for your
                  confirmation.
                </p>
                <p className="text-sm font-medium">Answering with</p>
                <p className="text-sm text-muted-foreground">
                  {status.data?.builtIn
                    ? "Built-in answers run on this server; nothing is sent elsewhere."
                    : `Language model: ${status.data?.model ?? "loading"}.`}
                </p>
                {status.data?.builtIn && status.data.configured ? (
                  <Link className="text-sm text-primary-text underline" to="/settings#privacy">
                    Privacy settings
                  </Link>
                ) : null}
                {(recent.data?.conversations.length ?? 0) > 0 ? (
                  <div className="border-t border-border pt-2">
                    <p className="mb-1 text-sm font-medium">Earlier conversations</p>
                    <ul className="space-y-1">
                      {recent.data?.conversations.slice(0, 5).map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => void openConversation(c.id)}
                            className="min-h-9 w-full truncate rounded px-2 text-left text-sm hover:bg-accent"
                          >
                            {c.title || "Conversation"}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </details>
            <Button
              variant="secondary"
              onClick={() => {
                setTurns([]);
                setConversationId(undefined);
              }}
            >
              <Plus aria-hidden="true" /> New chat
            </Button>
          </div>
        </header>
      ) : (
        <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="size-4 text-primary-text" aria-hidden="true" /> Assistant
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setTurns([]);
                setConversationId(undefined);
              }}
            >
              <Plus aria-hidden="true" /> New chat
            </Button>
            {onClose ? (
              <Button size="icon" variant="ghost" aria-label="Close assistant" onClick={onClose}>
                <X aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        <section aria-label="Conversation" className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col">
            <div
              className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
              role="log"
              aria-live="polite"
              aria-label="Messages"
            >
              {empty ? (
                <div className="mx-auto w-full max-w-3xl py-8">
                  <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-primary-soft text-primary-text">
                    <Sparkles className="size-5" aria-hidden="true" />
                  </div>
                  <h2 className="mt-3 text-center text-lg font-semibold">What would you like to know?</h2>
                  <p className="mx-auto mt-1 max-w-md text-center text-sm text-muted-foreground">
                    Try one of these, or type your own.
                  </p>
                  <div className="mx-auto mt-4 grid max-w-xl gap-2 sm:grid-cols-2">
                    {STARTERS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => ask(s)}
                        className="min-h-12 cursor-pointer rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-accent"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {turns.map((t, i) =>
                t.role === "user" ? (
                  <div
                    key={`u-${i}-${t.text.slice(0, 8)}`}
                    className="mx-auto flex w-full max-w-3xl justify-end"
                  >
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
                      <p
                        className={cn(
                          "whitespace-pre-line text-sm leading-relaxed",
                          t.failed && "text-danger",
                        )}
                      >
                        {t.text}
                      </p>

                      {t.proposals?.map((p) => {
                        const state = t.resolved?.[p.runId];
                        return (
                          <div
                            key={p.runId}
                            data-proposal={p.action}
                            className="rounded-lg border border-border bg-card p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-medium">{p.description || p.action}</p>
                              <Badge tone={p.riskClass === "high" ? "danger" : "warning"}>
                                Needs your yes
                              </Badge>
                            </div>
                            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                              {readable(p.input).map((r) => (
                                <div key={r.label} className="contents">
                                  <dt className="capitalize text-muted-foreground">{r.label}</dt>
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
                                <Button
                                  size="sm"
                                  variant="primary"
                                  loading={decide.isPending && decide.variables?.runId === p.runId}
                                  onClick={() => decide.mutate({ runId: p.runId, verb: "confirm" })}
                                >
                                  <Check aria-hidden="true" /> Confirm
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => decide.mutate({ runId: p.runId, verb: "reject" })}
                                >
                                  Not now
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {t.looked && t.looked.length > 0 ? (
                        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>Looked at:</span>
                          {[...new Set(t.looked.map((l) => LOOKED[l] ?? l))].map((l) => (
                            <span key={l} className="rounded-full border border-border px-2 py-0.5">
                              {l}
                            </span>
                          ))}
                        </p>
                      ) : null}

                      {i === turns.length - 1 && !t.failed && !send.isPending ? (
                        <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="Ask next">
                          {followUps(t.looked ?? [], t.proposals?.length ?? 0).map((f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => ask(f)}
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

              {send.isPending ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  Looking through your records
                </div>
              ) : null}
              <div ref={endRef} />
            </div>

            <form
              className="mx-auto flex w-full max-w-3xl items-end gap-2 rounded-full bg-muted/70 p-2"
              onSubmit={(e) => {
                e.preventDefault();
                ask(draft);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="sr-only"
                aria-label="Choose a file to attach"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.docx,.xlsx"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (!file) return;
                  const form = new FormData();
                  form.append("title", file.name.replace(/\.[^.]+$/, ""));
                  form.append("docType", "other");
                  form.append("file", file);
                  void fetch("/api/documents", {
                    method: "POST",
                    body: form,
                    headers: { "X-Financer-CSRF": "1" },
                    credentials: "same-origin",
                  }).then(async (response) => {
                    if (!response.ok) {
                      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
                      throw new ApiError(response.status, "upload_failed", body.error?.message ?? "Upload failed");
                    }
                    await qc.invalidateQueries({ queryKey: ["documents"] });
                    toast.success(`${file.name} saved in Documents. The assistant cannot read attachments yet.`);
                  }).catch((error: unknown) => toast.error(errorMessage(error)));
                }}
              />
              <Button type="button" variant="ghost" size="icon" className="rounded-full" aria-label="Add a file" onClick={() => fileInputRef.current?.click()}>
                <Plus aria-hidden="true" />
              </Button>
              <label className="sr-only" htmlFor="assistant-input">
                Ask a question
              </label>
              <textarea
                id="assistant-input"
                value={draft}
                rows={1}
                maxLength={2000}
                placeholder="Ask about your money, or say what to add"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    ask(draft);
                  }
                }}
                className="max-h-32 min-h-11 flex-1 resize-none rounded-full border-0 bg-transparent px-3 py-2.5 text-base outline-none ring-0 placeholder:text-muted-foreground focus-visible:ring-0 sm:text-sm"
              />
              <Button type="button" variant="ghost" size="icon" className="rounded-full" aria-label="Voice input (not configured yet)" disabled>
                <AudioLines aria-hidden="true" />
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="icon"
                disabled={!draft.trim() || send.isPending}
                aria-label="Send"
                className="rounded-full bg-primary text-primary-foreground"
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
