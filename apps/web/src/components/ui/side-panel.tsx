import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { useIsDesktop, useSideSlot } from "@/lib/side-slot";
import { Button } from "./button";

import { trl } from "@/lib/i18n";
/**
 * A panel that belongs to a page (not a pop-up): on a wide screen it sits in the right-hand column under the
 * top bar and the page narrows beside it; on a phone it is shown inline where you place it.
 */
export function SidePanel({
  title,
  description,
  onClose,
  children,
  actions,
  collapsible,
}: {
  title: string;
  description?: string;
  /** Omit when the panel is always there. */
  onClose?: () => void;
  children: ReactNode;
  actions?: ReactNode;
  /** Adds a button that folds the panel down to its title bar; the choice is remembered on this computer. */
  collapsible?: boolean;
}) {
  const storeKey = `financiere.panel.collapsed.${title}`;
  const [collapsed, setCollapsed] = useState(() => {
    if (!collapsible) return false;
    try {
      return localStorage.getItem(storeKey) === "1";
    } catch {
      return false;
    }
  });
  function toggle() {
    setCollapsed((was) => {
      try {
        localStorage.setItem(storeKey, was ? "0" : "1");
      } catch {
        /* the choice just is not remembered */
      }
      return !was;
    });
  }
  const desktop = useIsDesktop();
  const slot = useSideSlot();
  const body = (
    <section
      aria-label={title}
      data-side-panel="page"
      className={`flex min-h-0 flex-col rounded-lg border border-border bg-card text-card-foreground shadow-card ${collapsed ? "" : "flex-1"}`}
    >
      <header
        className={`flex items-start justify-between gap-3 p-4 ${collapsed ? "" : "border-b border-border"}`}
      >
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          {actions}
          {collapsible ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={collapsed ? `Show ${title}` : `Hide ${title}`}
              aria-expanded={!collapsed}
              onClick={toggle}
            >
              {collapsed ? <ChevronDown /> : <ChevronUp />}
            </Button>
          ) : null}
          {onClose ? (
            <Button variant="ghost" size="icon" aria-label={trl("Close")} onClick={onClose}>
              <X />
            </Button>
          ) : null}
        </div>
      </header>
      {collapsed ? null : <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>}
    </section>
  );
  if (desktop && slot) return createPortal(body, slot);
  return <div className="mb-4">{body}</div>;
}
