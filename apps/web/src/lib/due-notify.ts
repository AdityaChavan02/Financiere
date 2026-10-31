/**
 * Reminders for bills that are due, shown by the computer's own notification (a toast on Windows). Opt-in, per computer, and local
 * only: nothing is sent anywhere, the text carries a count and no names or amounts (a toast can be read over a shoulder), and at
 * most one is shown a day. It works while the app is open; a reminder with the app closed needs the desktop shell and is not here.
 */
export const NOTIFY_KEY = "financer.notifyDue";
const SEEN_KEY = "financer.notifiedOn";

interface HomeLike {
  comingUp?: { items?: { inDays: number; kind: string }[] };
  overview?: { overdueCount?: number };
}

export interface DueSummary {
  /** bills to pay today */
  today: number;
  /** bills past their date */
  overdue: number;
}

/** Bills to pay today and overdue ones; expected income is not a bill and is left out. */
export function dueSummary(home: HomeLike | undefined): DueSummary {
  const items = home?.comingUp?.items ?? [];
  return {
    today: items.filter((i) => i.inDays === 0 && i.kind !== "income").length,
    overdue: Math.max(0, home?.overview?.overdueCount ?? 0),
  };
}

/** The words of the toast, or null when there is nothing to say. Counts only. */
export function toastText(s: DueSummary, say: (en: string, vars?: Record<string, string | number>) => string): string | null {
  if (s.today === 0 && s.overdue === 0) return null;
  const parts: string[] = [];
  if (s.today > 0) parts.push(say("{n} bills to pay today", { n: s.today }));
  if (s.overdue > 0) parts.push(say("{n} overdue", { n: s.overdue }));
  return parts.join(", ");
}

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* nothing to remember it with: it may repeat, which is harmless */
  }
};

export const notifyEnabled = (): boolean => read(NOTIFY_KEY) === "1";
export const setNotifyEnabled = (on: boolean) => write(NOTIFY_KEY, on ? "1" : "0");
export const notifiedToday = (today: string): boolean => read(SEEN_KEY) === today;
export const markNotified = (today: string) => write(SEEN_KEY, today);

/** Asks the computer for permission and turns reminders on only if it is given. */
export async function turnOnReminders(): Promise<"on" | "denied" | "unsupported"> {
  if (typeof Notification === "undefined") return "unsupported";
  const answer = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (answer !== "granted") return "denied";
  setNotifyEnabled(true);
  return "on";
}
