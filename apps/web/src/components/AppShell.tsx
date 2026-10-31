import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  CircleHelp,
  LockKeyhole,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useProductName } from "@/lib/brand";
import { useT, trl } from "@/lib/i18n";
import { OPEN_HELP_EVENT } from "@/lib/ui-commands";
import { NAV, NAV_GROUPS } from "@/lib/nav";
import { clearSavedCache } from "@/lib/persist";
import { fetchTransactions, qk, useAccounts, useMe, useUserPreferences } from "@/lib/queries";
import { getShortcutBindings, SHORTCUTS, shortcutForEvent } from "@/lib/shortcuts";
import { SideSlotProvider } from "@/lib/side-slot";
import { useSimpleMode } from "@/lib/simple-mode";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { CommandPalette } from "./CommandPalette";
import { GlobalSearch, type GlobalSearchHandle } from "./GlobalSearch";
import { Notifications } from "./Notifications";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from "./ui/menu";

// phones: four primary destinations + a "More" menu with the rest (a bottom bar holds at most five items)
const MOBILE_PRIMARY = ["/", "/transactions", "/accounts", "/plan"];
const AssistantDock = lazy(() => import("@/pages/Assistant").then((m) => ({ default: m.AssistantPage })));
import { LicenseBanner } from "./LicenseBanner";
import { LanguageSync } from "./LanguageSync";
import { VOICE_TOGGLE_EVENT, VoicePill } from "./VoicePill";
import { WalkthroughCard } from "./WalkthroughCard";
import { initWalk, walkVisit } from "@/lib/walkthrough-store";
import { DueNotifier } from "./DueNotifier";

const HelpCenter = lazy(() => import("./HelpCenter").then((m) => ({ default: m.HelpCenter })));

export function ThemeMenu() {
  const { choice, setChoice, resolved } = useTheme();
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <Tooltip content={trl("Appearance")}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Appearance: ${choice}`}>
            {resolved === "dark" ? <Moon /> : <Sun />}
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent>
        <DropdownMenuLabel>{trl("Appearance")}</DropdownMenuLabel>
        {(
          [
            ["light", "Light", Sun],
            ["dark", "Dark", Moon],
            ["system", "Match my device", Monitor],
          ] as const
        ).map(([value, label, Icon]) => (
          <DropdownMenuItem key={value} onSelect={() => setChoice(value)}>
            <Icon aria-hidden="true" />
            {label}
            {choice === value ? <span className="ml-auto text-xs text-muted-foreground">{trl("Current")}</span> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate("/settings#appearance")}>
          <Palette aria-hidden="true" />
          Colour themes
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const SIDEBAR_KEY = "financer.sidebar";
const FOLD_KEY = "financer.sidebar.folded";

/** Which menu sections are folded, remembered on this device. */
function useFoldedGroups(): [Set<string>, (g: string) => void] {
  const [folded, setFolded] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem(FOLD_KEY);
      // first visit: the rarely used tidy-up tools start folded so everyday screens fit without scrolling
      return new Set(stored === null ? ["Tidy up"] : (JSON.parse(stored) as string[]));
    } catch {
      return new Set(["Tidy up"]);
    }
  });
  const toggle = (g: string) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify([...next]));
      } catch {
        /* still works for this visit */
      }
      return next;
    });
  return [folded, toggle];
}

/** Sidebar open or closed, remembered on this device. */
function useSidebarCollapsed(): [boolean, (v: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "collapsed";
    } catch {
      return false;
    }
  });
  const set = (v: boolean) => {
    setCollapsed(v);
    try {
      localStorage.setItem(SIDEBAR_KEY, v ? "collapsed" : "open");
    } catch {
      /* storage blocked: it still works for this visit */
    }
  };
  return [collapsed, set];
}

export function AppShell() {
  const me = useMe();
  const userPreferences = useUserPreferences();
  const accounts = useAccounts();
  const firstTransaction = useQuery({
    queryKey: qk.transactions({ setupReadiness: true }),
    queryFn: () => fetchTransactions({}, undefined, 1),
    staleTime: 30_000,
  });
  const product = useProductName();
  const tr = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpSection, setHelpSection] = useState<"guides" | "write" | undefined>(undefined);
  // the assistant can open Help ("open help", "I want to send a suggestion")
  useEffect(() => {
    const on = (e: Event) => {
      setHelpSection((e as CustomEvent<{ section?: "guides" | "write" }>).detail?.section);
      setHelpOpen(true);
    };
    window.addEventListener(OPEN_HELP_EVENT, on);
    return () => window.removeEventListener(OPEN_HELP_EVENT, on);
  }, []);
  // guides: this person's progress, and the pages they open
  useEffect(() => {
    if (me.data?.user.id) initWalk(me.data.user.id);
  }, [me.data?.user.id]);
  useEffect(() => {
    walkVisit(location.pathname);
  }, [location.pathname]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const [foldedGroups, toggleGroup] = useFoldedGroups();
  const { simple } = useSimpleMode();
  const assistantName = userPreferences.data?.assistantName || "Warren";
  const nav = NAV.filter((n) => !(simple && n.advanced)).map((n) =>
    n.to === "/assistant" ? { ...n, label: assistantName } : n,
  );
  const mobileNav = nav.filter((n) => MOBILE_PRIMARY.includes(n.to));
  const mobileMore = nav.filter((n) => !MOBILE_PRIMARY.includes(n.to));
  const searchRef = useRef<GlobalSearchHandle>(null);

  // Global bindings are user-configurable in Settings → Shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const combo = shortcutForEvent(e);
      if (!combo) return;
      const bindings = getShortcutBindings();
      const match = SHORTCUTS.find((item) => bindings[item.id] === combo);
      if (!match) return;
      const target = e.target;
      const editing =
        target instanceof HTMLElement &&
        (target.isContentEditable || target.matches("input, textarea, select"));
      if (editing && match.command !== "assistant" && match.command !== "search" && match.command !== "voice") return;
      e.preventDefault();
      switch (match.command) {
        case "search":
          searchRef.current?.focus();
          break;
        case "palette":
          setPaletteOpen((open) => !open);
          break;
        case "assistant":
          setAssistantOpen((open) => !open);
          break;
        case "add-transaction":
          navigate("/transactions?new=1");
          break;
        case "import":
          navigate("/import");
          break;
        case "scan":
          navigate("/scan");
          break;
        case "sidebar":
          setCollapsed(!collapsed);
          break;
        case "voice":
          window.dispatchEvent(new Event(VOICE_TOGGLE_EVENT));
          break;
        case "navigate":
          if (match.path) navigate(match.path);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsed, navigate, setCollapsed]);

  // After navigating, move focus to the page so keyboard and screen-reader users start at the top.
  // Not on the very first render: there the skip link must be the first Tab stop.
  const firstRender = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every route change on purpose
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* the cookie is gone either way on next load */
    }
    qc.clear();
    void clearSavedCache();
    toast.success("Signed out");
    navigate("/login");
  }

  const here =
    [...NAV]
      .filter((n) => (n.to === "/" ? location.pathname === "/" : location.pathname.startsWith(n.to)))
      .sort((a, b) => b.to.length - a.to.length)[0] ?? null;

  const isHere = (to: string) => (to === "/" ? location.pathname === "/" : location.pathname.startsWith(to));

  const name = me.data?.user.name ?? "";
  const onboardingKey = `financiere.onboarding.${me.data?.user.id ?? "unknown"}`;
  const onboardingState = (() => {
    try {
      return localStorage.getItem(onboardingKey) ?? "incomplete";
    } catch {
      return "incomplete";
    }
  })();
  const hasStartingData = Boolean(accounts.data?.length && firstTransaction.data?.transactions.length);
  const needsStartingData = ["/insights", "/reports"].includes(location.pathname);
  const dataLocked = needsStartingData && !hasStartingData;
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main"
        className="sr-only z-[100] rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        {trl("Skip to main content")}
      </a>

      {/* desktop sidebar: full, or a 64px icon rail; remembered per device */}
      <aside
        aria-label={trl("Sidebar")}
        data-collapsed={collapsed}
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col border-r print:hidden border-border bg-card transition-[width] duration-200 motion-reduce:transition-none lg:flex",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <div className={cn("flex h-14 items-center gap-2.5", collapsed ? "px-2" : "px-3")}>
          <Logo />
          {collapsed ? null : <span className="text-lg font-semibold tracking-tight">{product}</span>}
        </div>
        <nav
          aria-label={trl("Main")}
          className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4 [mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]"
        >
          {[...NAV_GROUPS, "Account" as const].map((group) => {
            const items = [
              ...(group === "Overview" && (onboardingState !== "complete" || !hasStartingData)
                ? [{ to: "/welcome", label: "Setup", icon: Sparkles, group: "Overview" as const }]
                : []),
              ...nav.filter((n) => n.group === group),
            ];
            if (items.length === 0) return null;
            const folded = !collapsed && foldedGroups.has(group) && !items.some((n) => isHere(n.to));
            return (
              <div key={group} className="mt-2 first:mt-1">
                {collapsed ? (
                  <div className="mx-3 mb-1 h-px bg-border" aria-hidden="true" />
                ) : (
                  <button
                    type="button"
                    aria-expanded={!folded}
                    onClick={() => toggleGroup(group)}
                    className="relative flex w-full cursor-pointer items-center justify-between rounded px-3 py-1.5 text-caption font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground"
                  >
                    {tr(group)}
                    <ChevronRight
                      className={cn("size-3 transition-transform", !folded && "rotate-90")}
                      aria-hidden="true"
                    />
                  </button>
                )}
                <div className={cn("space-y-0.5", folded && "hidden")}>
                  {items.map((item) => {
                    const locked = ["/", "/insights", "/reports"].includes(item.to) && !hasStartingData;
                    const link = (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end ?? false}
                        aria-label={collapsed ? tr(item.label) : undefined}
                        aria-disabled={locked || undefined}
                        title={
                          locked ? "Add an account and review a statement to unlock this view" : undefined
                        }
                        onClick={(event) => {
                          if (locked) event.preventDefault();
                        }}
                        className={({ isActive }) =>
                          cn(
                            "sidebar-item flex min-h-9 w-full items-center gap-3 rounded-md text-sm font-medium transition-colors",
                            collapsed ? "justify-center" : "px-3",
                            locked
                              ? "cursor-not-allowed text-muted-foreground/50"
                              : isActive
                                ? "bg-primary-soft text-primary-text"
                                : "text-muted-foreground hover:text-foreground",
                          )
                        }
                      >
                        <item.icon className="size-[18px] shrink-0" aria-hidden="true" />
                        {collapsed ? null : tr(item.label)}
                      </NavLink>
                    );
                    return collapsed ? (
                      <Tooltip key={item.to} content={tr(item.label)}>
                        {link}
                      </Tooltip>
                    ) : (
                      link
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
        <div className={cn("border-t border-border p-2", collapsed && "px-1")}>
          <Tooltip content={collapsed ? "Help" : "Help and guided tour"}>
            <Button
              type="button"
              variant="ghost"
              className={cn("w-full justify-start", collapsed && "justify-center px-0")}
              aria-label={trl("Help and guided tour")}
              onClick={() => setHelpOpen(true)}
            >
              <CircleHelp aria-hidden="true" />
              {collapsed ? null : "Help"}
            </Button>
          </Tooltip>
        </div>
      </aside>

      <div
        className={cn(
          "transition-[padding] duration-200 motion-reduce:transition-none",
          collapsed ? "lg:pl-16" : "lg:pl-60",
          "print:pl-0",
        )}
      >
        {/* top bar: where you are, search, alerts, appearance, account */}
        <header className="sticky top-0 z-20 flex h-14 print:hidden items-center gap-2 border-b border-border bg-background/90 px-3 backdrop-blur sm:gap-3 sm:px-4 lg:px-5">
          <Tooltip content={`Collapse or expand sidebar (${getShortcutBindings().sidebar || "no shortcut"})`}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setCollapsed(!collapsed)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              data-testid="sidebar-toggle"
              className="hidden shrink-0 hover:bg-transparent lg:inline-flex"
            >
              {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
            </Button>
          </Tooltip>
          <div className="flex items-center gap-2 lg:hidden">
            <Logo className="size-7" />
          </div>
          {here ? (
            <nav aria-label={trl("You are here")} className="hidden shrink-0 items-center gap-1 text-sm xl:flex">
              <span className="text-muted-foreground">{tr(here.group)}</span>
              <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span className="font-medium">{tr(here.label)}</span>
            </nav>
          ) : null}
          <div className="flex min-w-0 flex-1 justify-center">
            <GlobalSearch ref={searchRef} />
          </div>
          <div className="flex items-center gap-0.5">
            <Tooltip content={trl("Assistant (Ctrl Shift A)")}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={assistantOpen ? "Close assistant" : "Open assistant"}
                aria-pressed={assistantOpen}
                className="inline-flex"
                onClick={() => setAssistantOpen((o) => !o)}
              >
                {assistantOpen ? <X /> : <Sparkles />}
              </Button>
            </Tooltip>
            <Tooltip content={trl("Help")}>
              <Button variant="ghost" size="icon" aria-label={trl("Help")} onClick={() => setHelpOpen(true)}>
                <CircleHelp aria-hidden="true" />
              </Button>
            </Tooltip>
            <Notifications />
            <ThemeMenu />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`Account menu for ${name || "you"}`}>
                  <span className="flex size-8 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-text">
                    {initials || "?"}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>{me.data?.user.email ?? ""}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => navigate("/settings")}>
                  <Settings aria-hidden="true" /> Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={logout}>
                  <LogOut aria-hidden="true" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* page and, when one is open, the right-hand panel beside it: the panel starts under the top bar and
            the page narrows rather than being covered */}
        <SideSlotProvider slot={slot}>
          <div className="flex items-start gap-3 px-3 sm:px-4 lg:px-5 print:block print:px-0">
            <main
              id="main"
              ref={mainRef}
              tabIndex={-1}
              className="min-w-0 flex-1 pb-28 pt-4 outline-none lg:pb-8 print:p-0"
            >
              <LicenseBanner />
              {location.pathname === "/" && !hasStartingData ? (
                <section
                  className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary-soft/40 p-4"
                  aria-label={trl("Next step")}
                >
                  <div className="min-w-0">
                    <p className="font-medium">{trl("Your first money view is ready to take shape.")}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {trl("Add an account and import a statement when you’re ready. We’ll show only what your verified data supports.")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" onClick={() => navigate("/import")}>
                      {trl("Import a statement")}
                    </Button>
                    <Button variant="secondary" onClick={() => setHelpOpen(true)}>
                      {trl("Take the tour")}
                    </Button>
                  </div>
                </section>
              ) : null}
              {dataLocked ? (
                <section
                  className="mx-auto mt-12 max-w-xl rounded-2xl border border-border bg-card p-7 text-center shadow-sm"
                  aria-labelledby="data-needed-title"
                >
                  <span className="mx-auto grid size-12 place-items-center rounded-full bg-primary-soft text-primary-text">
                    <LockKeyhole aria-hidden="true" />
                  </span>
                  <h1 id="data-needed-title" className="mt-5 text-2xl font-semibold">
                    {trl("Let’s add a little context first.")}
                  </h1>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                    {trl("This view becomes useful after you add an account and review at least one statement. That way, we don’t show you misleading empty totals.")}
                  </p>
                  <div className="mt-6 flex flex-wrap justify-center gap-3">
                    <Button variant="primary" onClick={() => navigate("/accounts?new=1")}>
                      {trl("Add an account")}
                    </Button>
                    <Button variant="secondary" onClick={() => navigate("/import")}>
                      {trl("Import a statement")}
                    </Button>
                  </div>
                </section>
              ) : (
                <Outlet />
              )}
              <DueNotifier />
            </main>
            <aside
              ref={setSlot}
              aria-label={assistantOpen ? "Assistant sidebar" : "Side area"}
              className={cn(
                "print:hidden",
                assistantOpen
                  ? "fixed inset-x-0 bottom-14 top-14 z-40 flex flex-col border-l border-border bg-card px-4 pb-4 sm:inset-x-auto sm:right-0 sm:w-[26rem] lg:sticky lg:inset-auto lg:top-14 lg:h-[calc(100dvh-3.5rem)] lg:w-[22rem] lg:shrink-0 lg:px-0 lg:py-0 xl:w-[26rem]"
                  : "sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-[22rem] shrink-0 py-4 lg:flex lg:flex-col lg:gap-3 lg:empty:hidden xl:w-[26rem]",
              )}
            >
              {assistantOpen ? (
                <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">{trl("Opening assistant…")}</p>}>
                  <AssistantDock compact onClose={() => setAssistantOpen(false)} />
                </Suspense>
              ) : null}
            </aside>
          </div>
        </SideSlotProvider>
      </div>

      {/* mobile bottom navigation: five destinations, always icon + label */}
      <nav
        aria-label={trl("Main")}
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 print:hidden border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {mobileNav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end ?? false}
            className={({ isActive }) =>
              cn(
                "flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium",
                isActive ? "text-primary-text" : "text-muted-foreground",
              )
            }
          >
            <item.icon className="size-5" aria-hidden="true" />
            {tr(item.label)}
          </NavLink>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex min-h-14 cursor-pointer flex-col items-center justify-center gap-0.5 text-xs font-medium text-muted-foreground"
            >
              <Menu className="size-5" aria-hidden="true" />
              More
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="mb-2">
            {mobileMore.map((item) => (
              <DropdownMenuItem key={item.to} onSelect={() => navigate(item.to)}>
                <item.icon aria-hidden="true" />
                {tr(item.label)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onLogout={logout} />
      <Suspense fallback={null}>
        <HelpCenter open={helpOpen} onOpenChange={setHelpOpen} onNavigate={navigate} section={helpSection} />
        <WalkthroughCard onGo={(path) => navigate(path)} />
        <LanguageSync />
        <VoicePill />
      </Suspense>
    </div>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("size-8", className)} role="img" aria-label={useProductName()}>
      <rect width="64" height="64" rx="14" className="fill-primary" />
      <path
        d="M18 20h28M18 32h20M18 44h12"
        className="stroke-primary-foreground"
        strokeWidth="5"
        strokeLinecap="round"
        fill="none"
      />
      <circle cx="46" cy="44" r="7" fill="#fbbf24" />
    </svg>
  );
}

// keep qk referenced so a future route-level prefetch can import it from here
export const _queryKeys = qk;
