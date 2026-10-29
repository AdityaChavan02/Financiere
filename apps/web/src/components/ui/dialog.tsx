import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIsDesktop, useSideSlot } from "@/lib/side-slot";
import { cn } from "@/lib/utils";
import { Button } from "./button";

import { trl } from "@/lib/i18n";
/**
 * Dialog and Sheet (side drawer) on Radix: focus is trapped and restored, Escape closes,
 * the page behind is inert, and the title/description are announced by screen readers.
 */
const OpenContext = createContext<{ open: boolean; close: () => void }>({
  open: false,
  close: () => undefined,
});

/** The side panel currently drawn beside the page. Opening another one closes it, so two forms never stack. */
let activePanel: { close: () => void } | null = null;

/** Root that also tells the content whether it is open, so a side panel can be drawn beside the page. */
export function Dialog({
  open: openProp,
  defaultOpen,
  onOpenChange,
  children,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [inner, setInner] = useState(defaultOpen ?? false);
  const open = openProp ?? inner;
  return (
    <OpenContext.Provider
      value={{
        open,
        close: () => {
          setInner(false);
          onOpenChange?.(false);
        },
      }}
    >
      <DialogPrimitive.Root
        open={open}
        onOpenChange={(v) => {
          setInner(v);
          onOpenChange?.(v);
        }}
      >
        {children}
      </DialogPrimitive.Root>
    </OpenContext.Provider>
  );
}
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

function Overlay() {
  return (
    <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] animate-fade-in" />
  );
}

export function DialogContent({
  title,
  description,
  children,
  className,
  side,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  /** "right" renders a full-height sheet; omit for a centred dialog. */
  side?: "right";
}) {
  const { open, close } = useContext(OpenContext);
  const desktop = useIsDesktop();
  const slot = useSideSlot();
  if (side === "right" && desktop && slot) {
    return open
      ? createPortal(
          <InlinePanel title={title} description={description} close={close}>
            {children}
          </InlinePanel>,
          slot,
        )
      : null;
  }
  return (
    <DialogPrimitive.Portal>
      <Overlay />
      <DialogPrimitive.Content
        aria-describedby={description ? undefined : undefined}
        className={cn(
          "fixed z-50 flex max-h-[100dvh] flex-col bg-card text-card-foreground shadow-pop focus:outline-none",
          side === "right"
            ? "inset-y-0 right-0 w-full max-w-md animate-slide-in border-l border-border"
            : "left-1/2 top-1/2 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border animate-pop-in",
          className,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border p-5">
          <div>
            <DialogPrimitive.Title className="text-lg font-semibold tracking-tight">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon" aria-label={trl("Close")}>
              <X />
            </Button>
          </DialogPrimitive.Close>
        </header>
        <div className="overflow-y-auto p-5">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** The panel drawn in the right-hand column on a wide screen: not modal, the page beside it stays usable. */
function InlinePanel({
  title,
  description,
  children,
  close,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const me = { close: () => closeRef.current() };
    if (activePanel) activePanel.close();
    activePanel = me;
    return () => {
      if (activePanel === me) activePanel = null;
    };
  }, []);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-label={title}
      data-side-panel="dialog"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          (e.currentTarget.querySelector("[data-panel-close]") as HTMLElement | null)?.click();
        }
      }}
      className="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-card text-card-foreground shadow-card animate-slide-in focus:outline-none"
    >
      <header className="flex items-start justify-between gap-4 border-b border-border p-4">
        <div className="min-w-0">
          <DialogPrimitive.Title className="text-base font-semibold tracking-tight">
            {title}
          </DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">
              {description}
            </DialogPrimitive.Description>
          ) : null}
        </div>
        <DialogPrimitive.Close asChild>
          <Button variant="ghost" size="icon" aria-label={trl("Close")} data-panel-close>
            <X />
          </Button>
        </DialogPrimitive.Close>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </section>
  );
}

/** Confirmation for destructive actions: names the consequence, offers a safe default (Cancel). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  loading,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  /** Extra controls shown above the buttons (for example "move them to..."). */
  children?: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        {children}
        <div className="mt-4 flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="secondary">{trl("Cancel")}</Button>
          </DialogClose>
          <Button variant="danger" onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
