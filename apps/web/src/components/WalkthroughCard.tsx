import { Check, PartyPopper, X } from "lucide-react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import {
  clearFinished,
  markOffered,
  startGuide,
  stopGuide,
  useWalk,
} from "@/lib/walkthrough-store";
import { nextToTry, WALKTHROUGHS, walkthroughById } from "@/lib/walkthroughs";

import { trl } from "@/lib/i18n";
/**
 * The small card that walks a person through a guide. It sits in the corner, never covers the page's own controls in a
 * way that blocks them, and can be closed at any time. A step ticks itself only when the thing really happened.
 */
/** Drawn at the end of the page so no panel or dialog can sit on top of it, or hide its own buttons behind it. */
const onTop = (node: ReactNode) => createPortal(node, document.body);

export function WalkthroughCard({ onGo }: { onGo: (path: string) => void }) {
  const walk = useWalk();
  const { pathname } = useLocation();
  const active = walk.active ? walkthroughById(walk.active.id) : undefined;
  const finished = walk.justFinished ? walkthroughById(walk.justFinished) : undefined;
  const wrap =
    "guide-card fixed bottom-20 right-3 z-[60] w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border border-border bg-card p-4 shadow-lg md:bottom-4 md:right-4";

  if (active && walk.active) {
    const step = active.steps[walk.active.step];
    if (!step) return null;
    return onTop(
      <section className={wrap} aria-label={`Guide: ${active.title}`} data-testid="guide-card">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-primary-text">
              {active.title} · step {walk.active.step + 1} of {active.steps.length}
            </p>
            <ol className="mt-2 flex gap-1" aria-hidden="true">
              {active.steps.map((s, i) => (
                <li
                  key={s.text}
                  className={`h-1.5 w-6 rounded-full ${i < (walk.active?.step ?? 0) ? "bg-success" : i === walk.active?.step ? "bg-primary" : "bg-muted"}`}
                />
              ))}
            </ol>
          </div>
          <button type="button" aria-label={trl("Stop this guide")} className="rounded p-1 text-muted-foreground hover:text-foreground" onClick={stopGuide}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-3 text-sm font-medium" aria-live="polite" data-testid="guide-step">
          {step.text}
        </p>
        {step.hint ? <p className="mt-1 text-xs text-muted-foreground">{step.hint}</p> : null}
        <div className="mt-3 flex items-center gap-2">
          {step.goTo ? (
            <Button size="sm" variant="primary" onClick={() => onGo(step.goTo as string)}>
              {trl("Take me there")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={stopGuide}>
            {trl("Not now")}
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {trl("This step ticks by itself when it is done. You can stop any time and pick it up again from Help.")}
        </p>
      </section>,
    );
  }

  if (finished) {
    const next = nextToTry(walk);
    return onTop(
      <section className={wrap} aria-label={trl("Guide finished")} role="status" data-testid="guide-done">
        <p className="flex items-center gap-2 text-sm font-medium text-success">
          <PartyPopper className="size-4" aria-hidden="true" /> {finished.title}: done
        </p>
        <p className="mt-2 text-sm">{finished.finish}</p>
        <div className="mt-3 flex items-center gap-2">
          {next ? (
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                startGuide(next.id);
              }}
            >
              Next: {next.title}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={clearFinished}>
            {next ? "Not now" : "Close"}
          </Button>
        </div>
      </section>,
    );
  }

  // offered once, the first time, and only on the dashboard where it cannot hide anything the person needs on another
  // page; every guide stays available in Help afterwards
  if (!walk.offered && pathname === "/") {
    return onTop(
      <section className={wrap} aria-label={trl("A short tour")} data-testid="guide-offer">
        <p className="text-sm font-medium">{trl("Would you like a short tour?")}</p>
        <p className="mt-1 hidden text-xs text-muted-foreground sm:block">
          {WALKTHROUGHS.length} short guides, one small action at a time. About {WALKTHROUGHS.reduce((n, w) => n + w.minutes, 0)} minutes
          in all. Each ticks off by itself when you really do the step, and you can stop whenever you like.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              markOffered();
              startGuide((WALKTHROUGHS[0] as (typeof WALKTHROUGHS)[number]).id);
            }}
          >
            <Check aria-hidden="true" /> Show me
          </Button>
          <Button size="sm" variant="ghost" onClick={markOffered}>
            {trl("Not now")}
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">{trl("They are always in Help, under Guides.")}</p>
      </section>,
    );
  }
  return null;
}
