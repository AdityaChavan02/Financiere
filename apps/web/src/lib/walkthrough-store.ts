import { useSyncExternalStore } from "react";
import {
  advance,
  emptyWalkState,
  readState,
  type Signal,
  start,
  stop,
  type WalkEvent,
  type WalkState,
} from "./walkthroughs";

/**
 * Where the person is in the guides, kept for this person in this browser. Nothing here touches their data and nothing
 * leaves the computer. If storage is unavailable the guides still work for the session.
 */
let userId = "";
let state: WalkState = emptyWalkState();
const listeners = new Set<() => void>();
const key = (id: string) => `financiere.walkthroughs.${id}`;

function set(next: WalkState) {
  if (next === state) return;
  state = next;
  try {
    if (userId) localStorage.setItem(key(userId), JSON.stringify({ ...next, justFinished: null }));
  } catch {
    /* the guide still works until the page is closed */
  }
  for (const l of listeners) l();
}

/** Load this person's progress. Called once the person is known. */
export function initWalk(id: string) {
  if (id === userId) return;
  userId = id;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(id));
  } catch {
    /* read as nothing */
  }
  state = readState(raw);
  for (const l of listeners) l();
}

export const getWalk = (): WalkState => state;
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const useWalk = (): WalkState => useSyncExternalStore(subscribe, getWalk, getWalk);

export const startGuide = (id: string) => set(start(state, id));
export const stopGuide = () => set(stop(state));
export const markOffered = () => set({ ...state, offered: true });
export const clearFinished = () => set({ ...state, justFinished: null });

const here = () => (typeof window === "undefined" ? undefined : window.location.pathname);

/** Something really happened (the server said yes). */
export const walkEvent = (event: WalkEvent) => set(advance(state, { type: "event", event } satisfies Signal, here()));
/** The person opened a page. */
export const walkVisit = (path: string) => set(advance(state, { type: "visit", path } satisfies Signal, path));
