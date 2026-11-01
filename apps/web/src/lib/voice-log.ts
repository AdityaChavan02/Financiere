/**
 * A log of what the voice pill and Warren do, so a mistake can be found afterwards: what was heard, what it was read as, which
 * steps ran, what was said back, what was stopped and why. It goes to this computer's own server (a file in its data folder) and
 * nowhere else, only while the household's "voice log" switch is on, and long digit runs (account numbers) are masked there.
 */
let on = true;
let queue: { t: number; ev: string; [k: string]: unknown }[] = [];
let timer: number | undefined;
const session = Math.random().toString(36).slice(2, 8);

/** What is waiting to be sent belongs to the person who was signed in: it is dropped when someone else signs in. */
export function resetVoiceLog(): void {
  queue = [];
}

export function setVoiceLogEnabled(enabled: boolean): void {
  on = enabled;
  if (!enabled) queue = [];
}

async function flush(): Promise<void> {
  timer = undefined;
  const events = queue.splice(0, 100);
  if (events.length === 0) return;
  try {
    await fetch("/api/diagnostics/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Financer-CSRF": "1" },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify({ session, events }),
    });
  } catch {
    /* the log is a convenience: it never gets in the way */
  }
  if (queue.length > 0) schedule();
}

function schedule(): void {
  if (timer === undefined) timer = window.setTimeout(() => void flush(), 1200);
}

/** Records one thing that happened. `data` is small facts (text heard, a count, a duration), never audio. */
export function vlog(ev: string, data: Record<string, unknown> = {}): void {
  if (!on) return;
  queue.push({ t: Date.now(), ev, ...data });
  if (queue.length > 400) queue.splice(0, queue.length - 400);
  schedule();
}

// what is waiting is sent when the page is put away
if (typeof window !== "undefined") window.addEventListener("pagehide", () => void flush());
