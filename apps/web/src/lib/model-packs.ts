/** The model packs the app can download once the person says yes (option B), as the server lists them. */
export interface ModelPack {
  id: string;
  title: string;
  purpose: string;
  licence: string;
  /** Where the files come from, for example huggingface.co. Null while the pack is not published. */
  source: string | null;
  bytes: number;
  available: boolean;
  unavailable: string | null;
  installed: boolean;
  job: { state: "downloading" | "installed" | "failed"; file?: string; error?: string } | null;
}

/** "113 MB" or "1.4 GB": decimal units, the way a download is usually quoted. */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

export type PackState = "installed" | "downloading" | "failed" | "unavailable" | "ready";

/** What a pack is doing now. A finished download counts as installed even before the next list arrives. */
export function packState(p: ModelPack): PackState {
  if (p.installed || p.job?.state === "installed") return "installed";
  if (p.job?.state === "downloading") return "downloading";
  if (!p.available) return "unavailable";
  if (p.job?.state === "failed") return "failed";
  return "ready";
}

/** True while any pack is downloading, so the list keeps refreshing until it is done. */
export const anyDownloading = (packs: ModelPack[] | undefined): boolean =>
  (packs ?? []).some((p) => packState(p) === "downloading");
