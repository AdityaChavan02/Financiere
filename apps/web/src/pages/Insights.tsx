import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  CircleAlert,
  Lightbulb,
  MessageCircle,
  RefreshCw,
  Sparkles,
  ThumbsUp,
} from "lucide-react";
import { Link } from "react-router";
import { toast } from "sonner";
import { DataQualityNote } from "@/components/home/DataQualityNote";
import { PageHeader } from "@/components/PageHeader";
import type { DataQualityInfo } from "@/lib/data-quality";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { api } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
interface Insight {
  id: string;
  kind: string;
  tone: "good" | "watch" | "info";
  title: string;
  detail: string;
  evidence: string;
  link: string;
  ask: string;
}

const TONE = {
  good: { icon: ThumbsUp, box: "bg-success-soft text-success", word: "Good news" },
  watch: { icon: CircleAlert, box: "bg-warning-soft text-warning", word: "Worth a look" },
  info: { icon: Lightbulb, box: "bg-primary-soft text-primary-text", word: "Did you know" },
} as const;

/** Things worth noticing, each with the evidence behind it and a way to ask more. */
export function InsightsPage() {
  const qc = useQueryClient();
  const me = useMe();
  const canSync = me.data?.user.role === "owner" || me.data?.user.role === "admin";
  const q = useQuery({
    queryKey: ["insights"],
    queryFn: () =>
      api<{
        insights: Insight[];
        asOf: string;
        dataQuality?: DataQualityInfo;
        kinds: Record<string, { label: string; formula: string; minData: string }>;
      }>("/api/insights"),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["insights"] });
    await qc.invalidateQueries({ queryKey: ["home"] });
  };
  const hide = useMutation({
    mutationFn: (b: { id: string; days?: number }) =>
      api("/api/insights/dismiss", { method: "POST", body: b }),
    onSuccess: async (_r, b) => {
      await refresh();
      toast.success(b.days ? `Put off for ${b.days} days` : "Hidden", {
        action: {
          label: "Undo",
          onClick: () => {
            void api(`/api/insights/dismiss?id=${encodeURIComponent(b.id)}`, { method: "DELETE" }).then(
              refresh,
            );
          },
        },
      });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const index = useQuery({
    queryKey: ["embeddings-status"],
    queryFn: () =>
      api<{ enabled: boolean; model: string | null; embedded: number; total: number }>(
        "/api/embeddings/status",
      ),
  });
  const sync = useMutation({
    mutationFn: () => api<{ embedded: number }>("/api/embeddings/sync", { method: "POST" }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["embeddings-status"] });
      toast.success(
        r.embedded === 0 ? "Everything is already indexed" : `Indexed ${r.embedded} transactions`,
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const items = q.data?.insights ?? [];
  const kinds = q.data?.kinds ?? {};
  const KIND_ORDER = ["saving", "spending", "regular", "duplicates", "budget", "tidy"];
  const groups = KIND_ORDER.map((k) => ({ kind: k, items: items.filter((i) => i.kind === k) })).filter(
    (g) => g.items.length > 0,
  );

  return (
    <>
      <PageHeader
        title={trl("Insights")}
        description={trl("What stands out in your money right now. Each one shows what it rests on, so you can judge it.")}
        actions={
          <Button asChild variant="secondary">
            <Link to="/assistant">
              <Sparkles aria-hidden="true" /> Ask the assistant
            </Link>
          </Button>
        }
      />

      <DataQualityNote quality={q.data?.dataQuality} asOf={q.data?.asOf ?? ""} />

      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Lightbulb />}
            title={trl("Nothing stands out yet")}
            description={trl("Insights appear as your records build up: spending that jumps, payments made twice, prices that rise, and how your saving is moving.")}
          />
        </Card>
      ) : (
        <div className="space-y-8">
          {groups.map((g) => (
            <section key={g.kind} aria-labelledby={`kind-${g.kind}`}>
              <h2 id={`kind-${g.kind}`} className="text-base font-semibold">
                {kinds[g.kind]?.label ?? g.kind}
              </h2>
              {kinds[g.kind] ? (
                <details className="mt-1 text-sm text-muted-foreground">
                  <summary className="cursor-pointer">{trl("How this is worked out")}</summary>
                  <p className="mt-1">{kinds[g.kind]?.formula}</p>
                  <p className="mt-1">Needs: {kinds[g.kind]?.minData}</p>
                </details>
              ) : null}
              <ul className="mt-3 grid gap-4 xl:grid-cols-2" aria-label={kinds[g.kind]?.label ?? "Insights"}>
                {g.items.map((i) => {
                  const t = TONE[i.tone];
                  return (
                    <li key={i.id}>
                      <Card data-insight={i.id}>
                        <CardBody className="flex h-full flex-col gap-4">
                          <span
                            className={cn(
                              "inline-flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold",
                              t.box,
                            )}
                          >
                            <t.icon className="size-4" aria-hidden="true" />
                            <span>{t.word}</span>
                          </span>
                          <div className="min-w-0 flex-1">
                            <h2 className="text-lg font-semibold leading-snug">{i.title}</h2>
                            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{i.detail}</p>
                            <div className="mt-4 rounded-lg border border-border bg-muted/40 p-3">
                              <p className="text-caption font-semibold uppercase tracking-wide text-muted-foreground">
                                {trl("What we noticed")}
                              </p>
                              <p className="mt-1 text-sm leading-relaxed">{i.evidence}</p>
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border pt-3">
                            <Button asChild variant="secondary" size="sm">
                              <Link to={`/assistant?ask=${encodeURIComponent(i.ask)}`}>
                                <MessageCircle aria-hidden="true" /> Ask about this
                              </Link>
                            </Button>
                            <Button asChild variant="ghost" size="sm">
                              <Link to={i.link} aria-label={`Open: ${i.title}`}>
                                Open <ArrowRight aria-hidden="true" />
                              </Link>
                            </Button>
                            <span className="ml-auto flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => hide.mutate({ id: i.id, days: 7 })}
                                disabled={hide.isPending}
                              >
                                {trl("Not now")}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => hide.mutate({ id: i.id })}
                                disabled={hide.isPending}
                                aria-label={`This is wrong or not useful: hide ${i.title}`}
                              >
                                {trl("Hide")}
                              </Button>
                            </span>
                          </div>
                        </CardBody>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <Card className="mt-6" data-section="semantic">
        <CardHeader
          title={trl("Search by meaning")}
          description={trl("Finds transactions that mean the same thing, not only ones that share words: a search for “kirana” can find a grocery order.")}
        />
        <CardBody>
          {!index.data ? (
            <Skeleton className="h-10" />
          ) : index.data.enabled ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                On, using <span className="font-medium">{index.data.model}</span>.{" "}
                <span className="tnum text-muted-foreground">
                  {index.data.embedded} of {index.data.total} transactions indexed.
                </span>{" "}
                Use the search bar at the top; matches by meaning appear under “Similar”.
              </p>
              {canSync ? (
                <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate()}>
                  <RefreshCw aria-hidden="true" /> Index now
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Off. It needs a language model server with an embedding model (for example nomic-embed-text).
              Set <code className="rounded bg-muted px-1">LLM_BASE_URL</code> and{" "}
              <code className="rounded bg-muted px-1">EMBEDDING_MODEL</code> where the app runs. Until then,
              search still finds exact words and amounts.
            </p>
          )}
        </CardBody>
      </Card>
    </>
  );
}
