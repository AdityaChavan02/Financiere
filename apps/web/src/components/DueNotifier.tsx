import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { dueSummary, markNotified, notifiedToday, notifyEnabled, toastText } from "@/lib/due-notify";
import { trl } from "@/lib/i18n";
import { homeQuery } from "@/lib/queries";

/** Shows one reminder a day for bills due today or overdue, when the person switched reminders on. Renders nothing. */
export function DueNotifier() {
  const enabled = notifyEnabled() && typeof Notification !== "undefined" && Notification.permission === "granted";
  const home = useQuery({ ...homeQuery, enabled, refetchInterval: 30 * 60_000 });
  useEffect(() => {
    if (!enabled || !home.data) return;
    const today = new Date().toLocaleDateString("en-CA");
    if (notifiedToday(today)) return;
    const text = toastText(dueSummary(home.data as never), trl);
    if (!text) return;
    markNotified(today);
    try {
      new Notification(trl("Financiere"), { body: text, tag: "financiere-due" });
    } catch {
      /* the computer refused it: the in-app alerts still show the same bills */
    }
  }, [enabled, home.data]);
  return null;
}
