import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "@/lib/api";
import { anyDownloading, type ModelPack, packState } from "@/lib/model-packs";
import { useHouseholdSettings } from "@/lib/queries";

const asked = new Set<string>();

/**
 * Language and speech files come down by themselves unless the household turned that off in Settings. Only files that
 * are published and not here yet are asked for, each once per sign-in, and a failed one waits for the person to press
 * "Try again" instead of looping. The list keeps refreshing while anything downloads, and speech is looked for again when
 * the last one lands, so voice starts working without a restart.
 */
export function useAutoModelDownload(userId: string | undefined): void {
  const qc = useQueryClient();
  const settings = useHouseholdSettings();
  // only on settings that are current: the page can start from a saved copy, and a switch turned off since must be honoured first
  const current = settings.isSuccess && (settings.isFetchedAfterMount || !settings.isStale);
  const on = Boolean(userId) && current && settings.data?.settings.autoDownloadModels !== false;
  const packs = useQuery({
    queryKey: ["model-packs"],
    queryFn: () => api<ModelPack[]>("/api/models/packs"),
    enabled: on,
    refetchInterval: (q) => (anyDownloading(q.state.data) ? 2000 : false),
    retry: false,
  });
  const list = packs.data;
  const downloading = anyDownloading(list);
  useEffect(() => {
    if (!on || !list || !userId) return;
    for (const p of list) {
      const key = `${userId}:${p.id}`;
      if (packState(p) !== "ready" || asked.has(key)) continue;
      asked.add(key);
      // the household's setting is the yes; a viewer is refused by the server and the request is simply dropped
      void api("/api/models/install", { method: "POST", body: { pack: p.id, consent: true } })
        .then(() => qc.invalidateQueries({ queryKey: ["model-packs"] }))
        .catch(() => undefined);
    }
  }, [on, list, userId, qc]);
  const wasDownloading = downloading;
  useEffect(() => {
    if (!wasDownloading && list?.some((p) => p.installed)) {
      void qc.invalidateQueries({ queryKey: ["speech-status"] });
      void qc.invalidateQueries({ queryKey: ["agent-status"] });
    }
  }, [wasDownloading, list, qc]);
}
