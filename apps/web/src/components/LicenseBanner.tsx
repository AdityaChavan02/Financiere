import { useQuery } from "@tanstack/react-query";
import { TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";

import { trl } from "@/lib/i18n";
interface LicenseStatus {
  state: "none" | "valid" | "expiring" | "grace" | "expired";
  daysLeft: number | null;
  seats: number | null;
  holder: string;
}

/** The day `days` from today, as an ISO date in the person's own calendar. */
const inDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA");
};

/**
 * Shown only in the Windows app, only in the last days of a licence and in the grace days after it. The app keeps
 * working in both; this is a reminder, never a lock. The person can put it away for the rest of the day.
 */
export function LicenseBanner() {
  const q = useQuery({
    queryKey: ["desktop-license"],
    queryFn: () => api<LicenseStatus>("/api/desktop/license").catch(() => null),
    staleTime: 60 * 60_000,
  });
  const today = new Date().toLocaleDateString("en-CA");
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem("financiere.license.hidden") === today;
    } catch {
      return false;
    }
  });
  const s = q.data;
  if (!s || hidden || (s.state !== "expiring" && s.state !== "grace") || s.daysLeft === null) return null;

  const message =
    s.state === "expiring"
      ? s.daysLeft === 0
        ? "Your licence ends today. Renew it to keep using Financiere."
        : `Your licence ends on ${dateLabel(inDays(s.daysLeft))}, in ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"}. Renew it to keep using Financiere.`
      : `Your licence ended on ${dateLabel(inDays(s.daysLeft))}. Financiere keeps working for ${Math.max(0, 14 + s.daysLeft)} more day${14 + s.daysLeft === 1 ? "" : "s"}, then it will need a new licence. Your data is safe and stays on this computer.`;

  return (
    <div
      role="status"
      data-testid="license-banner"
      className="mb-3 flex items-start gap-3 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">{message}</p>
      <button
        type="button"
        aria-label={trl("Hide this reminder for today")}
        className="rounded p-1 hover:bg-black/5"
        onClick={() => {
          try {
            sessionStorage.setItem("financiere.license.hidden", today);
          } catch {
            /* hidden until the page is reloaded */
          }
          setHidden(true);
        }}
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
