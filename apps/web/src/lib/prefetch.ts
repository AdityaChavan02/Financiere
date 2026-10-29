/**
 * Start everything the first screen needs at the same moment, instead of one step after another.
 *
 * Without this the page opens like a relay: script arrives, then "who am I", then the screen's code, then the
 * screen's data. Here all four start together in main.tsx, before React has drawn anything, and the code for every
 * other screen is fetched once the browser is idle.
 */
import type { QueryClient } from "@tanstack/react-query";
import { accountsQuery, categoriesQuery, dashboardQuery, homeQuery, meQuery } from "./queries";
import { preloadAllRoutesWhenIdle, preloadRoute } from "./route-chunks";
import { hasSessionHint } from "./session-hint";

const SIGNED_OUT = ["/login", "/setup", "/join", "/reset"];

export function startEarly(qc: QueryClient, pathname = window.location.pathname): void {
  if (SIGNED_OUT.some((p) => pathname.startsWith(p))) return;
  preloadRoute(pathname);
  // nobody is known to be signed in: load only the code, and let the sign-in screen take over
  if (!hasSessionHint()) {
    preloadAllRoutesWhenIdle();
    return;
  }
  void qc.prefetchQuery(meQuery);
  if (pathname === "/") {
    void qc.prefetchQuery(homeQuery);
    void qc.prefetchQuery(dashboardQuery(6));
    void qc.prefetchQuery(accountsQuery);
    void qc.prefetchQuery(categoriesQuery);
  } else if (pathname.startsWith("/accounts") || pathname.startsWith("/transactions")) {
    void qc.prefetchQuery(accountsQuery);
    void qc.prefetchQuery(categoriesQuery);
  }
  preloadAllRoutesWhenIdle();
}
