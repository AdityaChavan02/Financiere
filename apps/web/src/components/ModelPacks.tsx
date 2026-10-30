import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { trl } from "@/lib/i18n";
import { anyDownloading, formatBytes, type ModelPack, packState } from "@/lib/model-packs";
import { errorMessage } from "@/lib/queries";

/**
 * Optional language and speech files. Nothing is fetched until the person presses yes on the screen that names the
 * size and where it comes from; the app works without them (typed requests and the screen language need none).
 */
export function ModelPacks() {
  const qc = useQueryClient();
  const [asking, setAsking] = useState<ModelPack | null>(null);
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
          "Optional. The app works without them. Each one is downloaded only if you say yes, and is kept on this computer. Your money records are never sent anywhere.",
        )}
      />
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
