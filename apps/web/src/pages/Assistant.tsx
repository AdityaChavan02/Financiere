import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PanelLeftClose, PanelLeftOpen, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { VoicePill } from "@/components/VoicePill";
import { WarrenTurns } from "@/components/WarrenTurns";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { trl } from "@/lib/i18n";
import { errorMessage, useUserPreferences } from "@/lib/queries";
import { useWarren } from "@/lib/warren";

/**
 * Warren as a page, and as the panel on the right (`compact`). Both show the one shared conversation. The page has no
 * message box of its own: the pill at the bottom of every screen is how you speak or type to Warren, and add a file. The
 * panel carries the same pill inside it.
 */
export function AssistantPage({
  compact = false,
  onClose,
}: {
  compact?: boolean;
  onClose?: () => void;
} = {}) {
  const qc = useQueryClient();
  const w = useWarren(qc);
  const preferences = useUserPreferences();
  const [params, setParams] = useSearchParams();
  const [historyOpen, setHistoryOpen] = useState(false);
  const sentFromLink = useRef(false);
  const name = preferences.data?.assistantName || "Warren";

  // where answers come from, said plainly: built-in answers stay in the app, a model is named
  const status = useQuery({
    queryKey: ["agent-status"],
    queryFn: () => api<{ builtIn: boolean; model: string }>("/api/agent/status"),
    staleTime: 60_000,
  });
  const recent = useQuery({
    queryKey: ["agent-conversations"],
    queryFn: () =>
      api<{ conversations: { id: string; title: string; updatedAt: string }[] }>("/api/agent/conversations"),
  });

  // a question can arrive in the link, from an insight
  const linked = params.get("ask");
  // biome-ignore lint/correctness/useExhaustiveDependencies: send once per arrival
  useEffect(() => {
    if (linked && !sentFromLink.current) {
      sentFromLink.current = true;
      void w.ask(linked);
      setParams({}, { replace: true });
    }
  }, [linked]);

  // the list of earlier chats is refreshed when an answer lands
  const turnCount = w.turns.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh on each new turn
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: ["agent-conversations"] });
  }, [turnCount]);

  async function openConversation(id: string) {
    try {
      const r = await api<{ messages: { role: "user" | "assistant"; content: string }[] }>(
        `/api/agent/conversations/${id}`,
      );
      w.load(
        id,
        r.messages.map((m) => ({ role: m.role, text: m.content })),
      );
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const iconButton = "!size-11 !min-h-11 hover:bg-transparent sm:!size-8 sm:!min-h-8";
  return (
    <div
      className={
        compact ? "flex h-full min-h-0 flex-col" : "flex h-[calc(100dvh-8rem)] min-h-[32rem] flex-col"
      }
    >
      <h1 className="sr-only">{name}</h1>
      {compact ? (
        <div className="flex h-11 shrink-0 items-center justify-between px-2">
          <Button
            size="icon"
            variant="ghost"
            className={iconButton}
            aria-label={trl("New chat")}
            onClick={w.newChat}
          >
            <Plus aria-hidden="true" />
          </Button>
          <span className="text-sm font-semibold">{name}</span>
          {onClose ? (
            <Button
              size="icon"
              variant="ghost"
              className={iconButton}
              aria-label={trl("Close assistant")}
              onClick={onClose}
            >
              <X aria-hidden="true" />
            </Button>
          ) : (
            <span className="size-8" />
          )}
        </div>
      ) : (
        <div className="flex h-11 shrink-0 items-center justify-between">
          <Button
            size="icon"
            variant="ghost"
            className={iconButton}
            aria-label={historyOpen ? "Hide previous chats" : "Show previous chats"}
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((open) => !open)}
          >
            {historyOpen ? <PanelLeftClose aria-hidden="true" /> : <PanelLeftOpen aria-hidden="true" />}
          </Button>
          <Button
            variant="ghost"
            className="min-h-11 border-0 bg-transparent px-2 hover:bg-transparent sm:min-h-8"
            onClick={w.newChat}
          >
            <Plus aria-hidden="true" /> New chat
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {!compact && historyOpen ? (
          <aside
            aria-label={trl("Previous chats")}
            className="w-64 shrink-0 overflow-y-auto border-r border-border bg-transparent pr-3"
          >
            <h2 className="mb-2 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {trl("Previous chats")}
            </h2>
            {(recent.data?.conversations.length ?? 0) > 0 ? (
              <ul className="space-y-1">
                {recent.data?.conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      onClick={() => void openConversation(conversation.id)}
                      className="min-h-9 w-full truncate rounded px-2 text-left text-sm text-muted-foreground hover:bg-transparent hover:text-foreground"
                    >
                      {conversation.title || "Conversation"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-2 text-sm text-muted-foreground">{trl("No previous chats yet.")}</p>
            )}
          </aside>
        ) : null}
        <section aria-label={trl("Conversation")} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <WarrenTurns />
          {!compact && status.data ? (
            <p className="pb-16 text-center text-caption text-muted-foreground">
              {status.data.builtIn
                ? "Built-in answers run in this app; nothing is sent elsewhere."
                : `Language model: ${status.data.model}.`}
            </p>
          ) : null}
          {compact ? (
            <div className="shrink-0 p-3">
              <VoicePill variant="docked" />
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
