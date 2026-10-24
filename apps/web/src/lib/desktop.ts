import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface DesktopStatus {
  /** True only inside the Windows app, where "remember me on this computer" exists. */
  enabled: boolean;
  remembered: boolean;
}

export function useDesktopStatus() {
  return useQuery({
    queryKey: ["desktop-status"],
    queryFn: () =>
      api<DesktopStatus>("/api/desktop/status").catch(() => ({ enabled: false, remembered: false })),
    staleTime: 60_000,
  });
}
