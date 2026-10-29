import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { useAuthStatus } from "./queries";

export interface DesktopStatus {
  /** True only inside the Windows app, where "remember me on this computer" exists. */
  enabled: boolean;
  remembered: boolean;
}

export function useDesktopStatus() {
  // only the Windows app has these routes, so the browser never asks (a 404 on every page load otherwise)
  const auth = useAuthStatus();
  return useQuery({
    queryKey: ["desktop-status"],
    enabled: auth.data?.desktop === true,
    queryFn: () =>
      api<DesktopStatus>("/api/desktop/status").catch(() => ({ enabled: false, remembered: false })),
    staleTime: 60_000,
  });
}
