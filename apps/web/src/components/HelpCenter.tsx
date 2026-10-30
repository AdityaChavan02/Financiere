import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Landmark,
  Search,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { FeedbackForm } from "@/components/FeedbackForm";
import { startGuide, useWalk } from "@/lib/walkthrough-store";
import { WALKTHROUGHS } from "@/lib/walkthroughs";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { AssistantPage } from "@/pages/Assistant";

import { trl } from "@/lib/i18n";
import { CREDITS } from "@/lib/credits-data";
const TOPICS = [
  {
    id: "start",
    label: "Getting started",
    path: "/",
    text: "Start with one account, then import a statement and check the date range, the opening balance we work out from it, and the detected columns before confirming. Your dashboard grows as verified data is added.",
    faq: "Why is my dashboard empty?",
    answer:
      "A file preview is not an import. An account and its transactions appear only after you create/select the account, review the statement, and confirm the import.",
  },
  {
    id: "accounts",
    label: "Accounts",
    path: "/accounts",
    text: "Accounts hold opening balances and transactions. Keep one ledger per real bank/card account; do not create duplicate accounts for different statement files.",
    faq: "Should I create one account per statement?",
    answer:
      "No. Create one ledger for the real account, then import later statements into that same ledger. This preserves a continuous balance history.",
  },
  {
    id: "transactions",
    label: "Transactions and imports",
    path: "/import",
    text: "Choose the right account, map statement columns, check the balance reconciliation and duplicate review, then commit. Imports do not overwrite earlier ledger entries.",
    faq: "What happens when I re-import a file?",
    answer:
      "Matching transaction keys are skipped as duplicates. Review the imported/skipped counts and any duplicate warnings before relying on the result.",
  },
  {
    id: "categories",
    label: "Categories and rules",
    path: "/categories",
    text: "Categories make spending understandable. When a merchant is ambiguous, correct the transaction yourself and create a rule only when the match is reliable.",
    faq: "Will Warren guess every UPI merchant correctly?",
    answer:
      "No. UPI descriptions can be ambiguous. Check uncertain items, correct them, and use exact-match hints or rules only when the merchant is identifiable.",
  },
  {
    id: "goals",
    label: "Goals and budgets",
    path: "/plan",
    text: "Goals describe what matters to you; budgets are optional guardrails. Treat projections as estimates, not promises.",
    faq: "Are projections guaranteed?",
    answer:
      "No. They are arithmetic estimates based on the inputs and assumptions shown. They are not a promise of returns or future wealth.",
  },
  {
    id: "wealth",
    label: "Investments and property",
    path: "/investments",
    text: "Record holdings, valuations and property separately. A valuation is only as current as its source and date; review it before relying on net-worth trends.",
    faq: "Why are assets separate from bank transactions?",
    answer:
      "A property valuation or holding value is not cash in a bank account. Keeping them separate avoids mixing balances with market estimates.",
  },
  {
    id: "assistant",
    label: "Warren and privacy",
    path: "/settings#assistant",
    text: "Warren can read only the records available to your account. Data-changing actions remain proposals until you confirm them. You can rename Warren and adjust communication preferences in Settings.",
    faq: "Does Warren train itself on my statements?",
    answer:
      "No. Your saved preferences/corrections can inform later responses when enabled, but they do not fine-tune or retrain the model. You can review and remove saved memories.",
  },
  {
    id: "settings",
    label: "Settings",
    path: "/settings",
    text: "Appearance, privacy, assistant preferences, shortcuts and backup options live in Settings. Review privacy choices before enabling any model endpoint.",
    faq: "Can I change these choices later?",
    answer:
      "Yes. Preferences, themes, assistant behaviour and privacy controls can be revisited in Settings.",
  },
] as const;

function ProductPreview({ id, label }: { id: string; label: string }) {
  const transactionView = id === "transactions" || id === "categories";
  const planning = id === "goals";
  const assistant = id === "assistant";
  return (
    <div
      key={id}
      className="help-demo-enter overflow-hidden rounded-xl border border-border bg-background shadow-sm"
      role="img"
      aria-label={`Animated preview of ${label}`}
    >
      <div className="flex h-9 items-center gap-2 border-b border-border bg-muted/50 px-3">
        <span className="size-2 rounded-full bg-danger/70" />
        <span className="size-2 rounded-full bg-warning/80" />
        <span className="size-2 rounded-full bg-success/80" />
        <div className="ml-3 flex h-5 min-w-0 flex-1 items-center gap-1 rounded bg-card px-2 text-[10px] text-muted-foreground">
          <Search className="size-3" /> financiere.local{TOPICS.find((t) => t.id === id)?.path}
        </div>
      </div>
      <div className="grid min-h-56 grid-cols-[7.5rem_1fr] sm:grid-cols-[9rem_1fr]">
        <div className="space-y-1 border-r border-border p-2">
          {["Overview", "Accounts", "Transactions", "Plan", "Help"].map((item) => (
            <div
              key={item}
              className={cn(
                "truncate rounded px-2 py-1.5 text-[10px] transition-colors",
                (
                  transactionView
                    ? item === "Transactions"
                    : planning
                      ? item === "Plan"
                      : assistant
                        ? item === "Help"
                        : item === "Overview"
                )
                  ? "bg-primary-soft font-medium text-primary-text"
                  : "text-muted-foreground",
              )}
            >
              {item}
            </div>
          ))}
        </div>
        <div className="min-w-0 p-3 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] text-muted-foreground">Your money · {label}</p>
              <p className="text-sm font-semibold">
                {transactionView
                  ? "Review your activity"
                  : planning
                    ? "A goal, one step at a time"
                    : assistant
                      ? "Ask Warren"
                      : "Your financial overview"}
              </p>
            </div>
            <span className="grid size-7 place-items-center rounded-full bg-primary-soft text-primary-text">
              <Sparkles className="size-3.5" />
            </span>
          </div>
          {transactionView ? (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-[1fr_auto] rounded-lg border border-border p-2">
                <div className="flex items-center gap-2 text-xs">
                  <Wallet className="size-3 text-primary-text" /> UPI · Grocery merchant
                </div>
                <span className="text-xs text-danger">− ₹840</span>
                <div className="col-span-2 mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{trl("Suggested: Groceries · review before saving")}</span>
                  <span className="rounded-full bg-warning/15 px-2 py-0.5">{trl("Needs review")}</span>
                </div>
              </div>
              <div className="rounded-lg border border-border p-2">
                <div className="flex justify-between text-xs">
                  <span>{trl("Monthly total")}</span>
                  <span>₹12,450</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full w-2/3 rounded-full bg-primary" />
                </div>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {trl("Totals update from imported transactions")}
                </p>
              </div>
            </div>
          ) : planning ? (
            <div className="mt-3 rounded-lg border border-border p-3">
              <div className="flex items-center gap-2">
                <Landmark className="size-4 text-primary-text" />
                <span className="text-xs font-medium">{trl("Emergency fund")}</span>
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-lg font-semibold">₹42,000</span>
                <span className="text-[10px] text-muted-foreground">{trl("of ₹1,00,000")}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full w-[42%] rounded-full bg-primary" />
              </div>
              <p className="mt-2 flex items-center gap-1 text-[10px] text-success">
                <Check className="size-3" /> Progress uses your saved contributions
              </p>
            </div>
          ) : assistant ? (
            <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
              <p className="text-[10px] text-muted-foreground">{trl("You · “How much did I spend on food?”")}</p>
              <div className="rounded-md bg-primary-soft/70 p-2 text-xs">
                Your imported transactions show <b>₹8,240</b> in Food this month. I’ve included 18 categorized
                transactions; 3 uncategorized rows are not included.
              </div>
              <p className="text-[10px] text-muted-foreground">
                {trl("An answer grounded in your ledger, with its coverage explained.")}
              </p>
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-border p-2">
                <p className="text-[10px] text-muted-foreground">{trl("Accounts")}</p>
                <p className="mt-1 text-sm font-semibold">{trl("2 accounts")}</p>
                <div className="mt-2 flex items-center gap-1 text-[10px] text-success">
                  <ArrowDownLeft className="size-3" /> Income
                </div>
              </div>
              <div className="rounded-lg border border-border p-2">
                <p className="text-[10px] text-muted-foreground">{trl("This month")}</p>
                <p className="mt-1 text-sm font-semibold">₹36,200</p>
                <div className="mt-2 flex items-center gap-1 text-[10px] text-danger">
                  <ArrowUpRight className="size-3" /> Spending
                </div>
              </div>
              <div className="col-span-2 rounded-lg border border-dashed border-border p-2 text-[10px] text-muted-foreground">
                {trl("Every number is derived from saved account and transaction records.")}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The components this product is built on, with the licence and credit line of each (generated from docs/third-party/credits.json). */
function CreditsPanel() {
  return (
    <section className="min-w-0 overflow-y-auto rounded-xl border border-border p-4" aria-label={trl("Credits")}>
      <p className="text-xs font-medium uppercase tracking-wide text-primary-text">{trl("Credits")}</p>
      <h2 className="mt-2 text-xl font-semibold">{trl("Built on free and open components")}</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {trl("Each component below is used under the licence named.")}
      </p>
      <ul className="mt-4 space-y-3">
        {CREDITS.map((c) => (
          <li key={c.name} className="rounded-lg border border-border p-3">
            <p className="text-sm font-medium">
              {c.name} <span className="text-xs text-muted-foreground">({c.licence})</span>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{c.credit}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HelpCenter({
  open,
  onOpenChange,
  onNavigate,
  section,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (path: string) => void;
  /** Which part to show when opened from outside (the assistant): the guides, or the form to write to us. */
  section?: "guides" | "write";
}) {
  const [selected, setSelected] = useState<(typeof TOPICS)[number]["id"]>("start");
  const [tourIndex, setTourIndex] = useState<number | null>(null);
  const [faqOpen, setFaqOpen] = useState(false);
  // the "write to us" form takes the middle panel when it is chosen
  const [writing, setWriting] = useState(false);
  const [guides, setGuides] = useState(false);
  const [credits, setCredits] = useState(false);
  useEffect(() => {
    if (!open || !section) return;
    setWriting(section === "write");
    setGuides(section === "guides");
    setCredits(false);
  }, [open, section]);
  const walk = useWalk();
  const topic = TOPICS.find((item) => item.id === selected) ?? TOPICS[0]!;
  const active = tourIndex === null ? topic : (TOPICS[tourIndex] ?? TOPICS[0]!);

  function moveTour(index: number) {
    const bounded = Math.max(0, Math.min(TOPICS.length - 1, index));
    setTourIndex(bounded);
    setFaqOpen(false);
    setSelected(TOPICS[bounded]!.id);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={trl("Help and guided tour")}
        description={trl("Explore a topic, take an interactive product tour, or ask Warren.")}
        className="h-[92dvh] w-[calc(100vw-1rem)] max-h-[92dvh] max-w-[96rem] overflow-hidden p-0 sm:w-[calc(100vw-2rem)]"
      >
        <div className="grid min-h-[68dvh] gap-4 lg:h-[74dvh] lg:min-h-0 lg:grid-cols-[13rem_minmax(16rem,1fr)_minmax(20rem,0.9fr)]">
          <nav
            aria-label={trl("Help topics")}
            className="min-w-0 border-b border-border pb-3 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:pr-3"
          >
            <Button
              variant="primary"
              className="mb-2 w-full"
              onClick={() => {
                setWriting(false);
                setGuides(false);
                setCredits(false);
                moveTour(0);
              }}
            >
              {trl("Start guided tour")}
            </Button>
            <Button
              variant="secondary"
              className="mb-2 w-full"
              aria-pressed={guides}
              onClick={() => {
                setWriting(false);
                setGuides(true);
                setCredits(false);
              }}
            >
              {trl("Guides")}
            </Button>
            <Button
              variant="secondary"
              className="mb-2 w-full"
              aria-pressed={writing}
              onClick={() => {
                setGuides(false);
                setCredits(false);
                setWriting(true);
              }}
            >
              {trl("Write to us")}
            </Button>
            <Button
              variant="secondary"
              className="mb-3 w-full"
              aria-pressed={credits}
              onClick={() => {
                setGuides(false);
                setWriting(false);
                setCredits(true);
              }}
            >
              {trl("Credits")}
            </Button>
            <ul className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
              {TOPICS.map((item, index) => (
                <li key={item.id} className="shrink-0 lg:shrink">
                  <button
                    type="button"
                    aria-current={!writing && active.id === item.id ? "page" : undefined}
                    onClick={() => {
                      setWriting(false);
                      setGuides(false);
                      setCredits(false);
                      setTourIndex(null);
                      setSelected(item.id);
                      setFaqOpen(false);
                    }}
                    className={cn(
                      "sidebar-item min-h-10 rounded-md px-3 text-left text-sm",
                      active.id === item.id
                        ? "bg-primary-soft font-medium text-primary-text"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tourIndex !== null ? `${index + 1}. ` : ""}
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          {guides ? (
            <section className="min-w-0 overflow-y-auto rounded-xl border border-border p-4" aria-label={trl("Guides")}>
              <p className="text-xs font-medium uppercase tracking-wide text-primary-text">{trl("Guides")}</p>
              <h2 className="mt-2 text-xl font-semibold">{trl("Short guides, one small action at a time")}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {trl("Each guide ticks a step off by itself when you really do it. You can stop whenever you like and start it again here.")}
              </p>
              <ul className="mt-4 space-y-3">
                {WALKTHROUGHS.map((w) => {
                  const done = walk.done.includes(w.id);
                  return (
                    <li key={w.id} className="rounded-lg border border-border p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium">
                            {w.title}
                            {done ? <span className="ml-2 rounded-full bg-success-soft px-2 py-0.5 text-xs text-success">{trl("Done")}</span> : null}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {w.promise} About {w.minutes} minute{w.minutes === 1 ? "" : "s"}, {w.steps.length} step{w.steps.length === 1 ? "" : "s"}.
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant={done ? "secondary" : "primary"}
                          onClick={() => {
                            startGuide(w.id);
                            onOpenChange(false);
                          }}
                        >
                          {done ? "Do it again" : "Start"}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : credits ? (
            <CreditsPanel />
          ) : writing ? (
            <section className="min-w-0 overflow-y-auto rounded-xl border border-border p-4" aria-label={trl("Write to us")}>
              <FeedbackForm />
            </section>
          ) : (
          <section
            key={active.id}
            className="min-w-0 overflow-y-auto rounded-xl border border-border p-4"
            aria-live="polite"
          >
            <p className="text-xs font-medium uppercase tracking-wide text-primary-text">
              {tourIndex === null ? "Quick help" : `Guided tour · ${tourIndex + 1} of ${TOPICS.length}`}
            </p>
            <h2 className="mt-2 text-xl font-semibold">{active.label}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{active.text}</p>
            {tourIndex !== null ? (
              <div className="mt-4">
                <ProductPreview id={active.id} label={active.label} />
                <p className="mt-2 text-[11px] text-muted-foreground">
                  {trl("Illustrative demo · example values only. Your records are not changed by the tour.")}
                </p>
              </div>
            ) : null}
            <button
              type="button"
              aria-expanded={faqOpen}
              onClick={() => setFaqOpen((v) => !v)}
              className="mt-4 flex w-full items-center justify-between rounded-lg border border-border p-3 text-left text-sm font-medium"
            >
              <span>FAQ · {active.faq}</span>
              <ChevronDown className={cn("size-4 transition-transform", faqOpen && "rotate-180")} />
            </button>
            {faqOpen ? (
              <p className="rounded-b-lg border-x border-b border-border px-3 py-3 text-sm leading-relaxed text-muted-foreground">
                {active.answer}
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  onNavigate(active.path);
                  onOpenChange(false);
                }}
              >
                {trl("Open this area")}
              </Button>
              {tourIndex !== null ? (
                <>
                  <Button variant="ghost" disabled={tourIndex === 0} onClick={() => moveTour(tourIndex - 1)}>
                    {trl("Previous")}
                  </Button>
                  {tourIndex < TOPICS.length - 1 ? (
                    <Button variant="primary" onClick={() => moveTour(tourIndex + 1)}>
                      Next demo <ArrowRight className="size-4" />
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      onClick={() => {
                        setTourIndex(null);
                        onOpenChange(false);
                      }}
                    >
                      {trl("Finish tour")}
                    </Button>
                  )}
                </>
              ) : null}
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              {trl("The tour is a guided, animated walkthrough with examples and FAQs—not a recording. Demo figures are illustrative; the tour never edits your data.")}
            </p>
          </section>
          )}
          <section
            className="flex min-h-[28rem] min-w-0 flex-col overflow-hidden rounded-xl border border-border lg:min-h-0"
            aria-label={trl("Ask Warren for help")}
          >
            <AssistantPage compact />
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
