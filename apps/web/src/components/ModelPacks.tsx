import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/menu";
import { api } from "@/lib/api";
import { trl } from "@/lib/i18n";
import { anyDownloading, formatBytes, type ModelPack, packState } from "@/lib/model-packs";
import { errorMessage, useHouseholdSettings } from "@/lib/queries";

/**
 * Language and speech files. They come down by themselves (a household setting, on unless switched off here), from the
 * sources named below, and stay on this computer. With the switch off, each one is downloaded only after the person
 * presses yes on a screen that names the size and where it comes from. The app works without them.
 */
export function ModelPacks() {
  const qc = useQueryClient();
  const [asking, setAsking] = useState<ModelPack | null>(null);
  const settings = useHouseholdSettings();
  const auto = settings.data?.settings.autoDownloadModels !== false;
  const setAuto = useMutation({
    mutationFn: (on: boolean) => api("/api/settings", { method: "PATCH", body: { set: { autoDownloadModels: on } } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["household-settings"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const packs = useQuery({
    queryKey: ["model-packs"],
    queryFn: () => api<ModelPack[]>("/api/models/packs"),
    // keep looking while a download runs, then stop
    refetchInterval: (q) => (anyDownloading(q.state.data) ? 2000 : false),
  });
  const install = useMutation({
    mutationFn: (id: string) =>
      api("/api/models/install", { method: "POST", body: { pack: id, consent: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["model-packs"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!packs.data || packs.data.length === 0) return null;
  return (
    <Card className="mb-4">
      <CardHeader
        title={trl("Language and speech files")}
        description={trl(
          "These make speaking, listening and understanding work. They download by themselves and stay on this computer. Your money records are never sent anywhere.",
        )}
      />
      <div className="mx-5 mb-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
        <div>
          <p id="auto-models-label" className="text-sm font-medium">
            {trl("Download these automatically")}
          </p>
          <p className="text-sm text-muted-foreground">
            {trl("Turn this off to be asked before each one is downloaded.")}
          </p>
        </div>
        <Switch aria-labelledby="auto-models-label" checked={auto} onCheckedChange={(on) => setAuto.mutate(on)} />
      </div>
      <CardBody>
        <ul className="space-y-3">
          {packs.data.map((p) => {
            const state = packState(p);
            return (
              <li
                key={p.id}
                className="flex items-start justify-between gap-4 rounded-lg border border-border p-4"
              >
                <div>
                  <p className="text-sm font-medium">{p.title}</p>
                  <p className="text-sm text-muted-foreground">{p.purpose}</p>
                  {state === "unavailable" ? (
                    <p className="mt-1 text-sm text-muted-foreground">{trl("Not available yet.")}</p>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {trl("Size")}: {formatBytes(p.bytes)} · {trl("From")}: {p.source} · {trl("Licence")}:{" "}
                      {p.licence}
                    </p>
                  )}
                  {state === "failed" ? (
                    <p role="alert" className="mt-1 text-sm text-danger">
                      {trl("The download did not finish. Nothing was kept. You can try again.")}
                      {p.job?.error ? <span className="mt-0.5 block text-xs">{p.job.error}</span> : null}
                    </p>
                  ) : null}
                </div>
                <div className="shrink-0 text-right text-sm">
                  {state === "installed" ? (
                    <span className="text-muted-foreground">{trl("Installed")}</span>
                  ) : null}
                  {state === "downloading" ? (
                    <span role="status" className="text-muted-foreground">
                      {trl("Downloading…")}
                    </span>
                  ) : null}
                  {state === "ready" || state === "failed" ? (
                    <Button size="sm" onClick={() => setAsking(p)}>
                      {state === "failed" ? trl("Try again") : trl("Download")}
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </CardBody>
      <Dialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
        {asking ? (
          <DialogContent
            title={`${trl("Download")}: ${asking.title}`}
            description={trl(
              "This will download the files below from the internet once, and keep them on this computer.",
            )}
          >
            <dl className="space-y-1 text-sm">
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{trl("Size")}</dt>
                <dd>{formatBytes(asking.bytes)}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{trl("From")}</dt>
                <dd>{asking.source}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{trl("Licence")}</dt>
                <dd>{asking.licence}</dd>
              </div>
            </dl>
            <p className="mt-3 text-sm text-muted-foreground">
              {trl(
                "Only the files are fetched. Nothing about you or your money is sent. You can keep using the app while it downloads, or skip it.",
              )}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Not now")}</Button>
              </DialogClose>
              <Button
                variant="primary"
                loading={install.isPending}
                onClick={() => install.mutate(asking.id, { onSettled: () => setAsking(null) })}
              >
                {trl("Yes, download")}
              </Button>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </Card>
  );
}
