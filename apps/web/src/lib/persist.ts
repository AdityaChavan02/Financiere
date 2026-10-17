/**
 * Keeps what the app last knew on this device, so opening it shows your numbers at once instead of after a round trip.
 *
 * The server data the screens read (React Query's cache) is saved to this browser's own storage a moment after it
 * changes, and put back before the first screen is drawn. The screens then refresh quietly in the background.
 *  - It never leaves the device, and signing out wipes it.
 *  - A different build of the app, a different person, or data older than a week is discarded, never shown.
 *  - If storage is unavailable (private window, full disk) the app simply behaves as before.
 */
import { setFormatLocale } from "@financer/core";
import { type DehydratedState, dehydrate, hydrate, type QueryClient } from "@tanstack/react-query";
import type { Me } from "./types";

declare const __BUILD_ID__: string;

const DB = "financiere";
const STORE = "cache";
const KEY = "queries";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BYTES = 4 * 1024 * 1024;
/**
 * Not saved: public or huge data, anything only useful live, and the Board, whose canvas takes the saved document
 * as its own and writes it back (it must always be loaded from the server, never from an older copy).
 */
const NOT_SAVED = new Set([
  "auth-status",
  "ocr-manifest",
  "search",
  "search-semantic",
  "embeddings-status",
  "agent-status",
  "board",
  "boards",
  "board-pick",
]);

interface Saved {
  build: string;
  savedAt: number;
  userId: string | null;
  state: DehydratedState;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function read(): Promise<Saved | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE).objectStore(STORE).get(KEY);
    r.onsuccess = () => resolve(r.result as Saved | undefined);
    r.onerror = () => reject(r.error);
  });
}

async function write(value: Saved | undefined): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    if (value) tx.objectStore(STORE).put(value, KEY);
    else tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

let owner: string | null = null;

/** Put the last saved data back. Resolves quickly even if storage is slow or missing. */
export async function restoreCache(qc: QueryClient): Promise<void> {
  try {
    const saved = await Promise.race([
      read(),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 400)),
    ]);
    if (!saved || saved.build !== __BUILD_ID__ || Date.now() - saved.savedAt > MAX_AGE_MS) return;
    hydrate(qc, saved.state);
    owner = saved.userId;
    // everything remembered is good for the first paint only: each screen shows it at once and refreshes it from the
    // server the first time it is used, so a change made elsewhere (or a sign-in that has ended) is never hidden
    void qc.invalidateQueries();
    const me = qc.getQueryData<Me>(["me"]);
    if (me) setFormatLocale(me.household.locale); // the sign-in check that normally sets this will not run first
  } catch {
    /* no storage: behave as if nothing was saved */
  }
}

/** Forget everything saved (sign-out, or a different person signing in). */
export async function clearSavedCache(): Promise<void> {
  owner = null;
  try {
    await write(undefined);
  } catch {
    /* nothing to clear */
  }
}

/** Save the cache shortly after it changes and when the page is hidden; notice a different person signing in. */
export function startPersisting(qc: QueryClient): void {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const save = () => {
    timer = undefined;
    try {
      const state = dehydrate(qc, {
        shouldDehydrateQuery: (q) => q.state.status === "success" && !NOT_SAVED.has(String(q.queryKey[0])),
      });
      if (JSON.stringify(state).length > MAX_BYTES) return;
      const me = qc.getQueryData<Me>(["me"]);
      if (!me) return; // nobody is signed in
      void write({ build: __BUILD_ID__, savedAt: Date.now(), userId: me.user.id, state }).catch(() => {});
    } catch {
      /* skip this save */
    }
  };
  const later = () => {
    if (!timer) timer = setTimeout(save, 1500);
  };

  qc.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" && event.type !== "removed") return;
    if (event.query.queryKey[0] === "me" && event.type === "updated") {
      const me = event.query.state.data as Me | undefined;
      if (me && owner && owner !== me.user.id) {
        // somebody else signed in on this device: nothing of the previous person may stay
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
        void clearSavedCache();
      }
      if (me) owner = me.user.id;
    }
    later();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (timer) clearTimeout(timer);
      save();
    }
  });
}
