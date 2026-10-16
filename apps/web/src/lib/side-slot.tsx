import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

/**
 * The right-hand column of the app shell. Panels render into it, so on a wide screen they open below the
 * top bar and the page content narrows beside them instead of being covered.
 */
const SlotContext = createContext<HTMLElement | null>(null);

export function SideSlotProvider({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return <SlotContext.Provider value={slot}>{children}</SlotContext.Provider>;
}

export function useSideSlot(): HTMLElement | null {
  return useContext(SlotContext);
}

/** The width from which a panel sits beside the page (matches Tailwind `lg`). */
export const DESKTOP_QUERY = "(min-width: 1024px)";

export function useIsDesktop(): boolean {
  const [yes, setYes] = useState(() =>
    typeof window === "undefined" ? true : window.matchMedia(DESKTOP_QUERY).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const on = () => setYes(mq.matches);
    mq.addEventListener("change", on);
    on();
    return () => mq.removeEventListener("change", on);
  }, []);
  return yes;
}
