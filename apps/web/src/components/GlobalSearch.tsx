import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Building2,
  CalendarClock,
  Coins,
  FileText,
  HandCoins,
  Landmark,
  type LucideIcon,
  PiggyBank,
  Receipt,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tags,
  Target,
  UserRound,
} from "lucide-react";
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, download } from "@/lib/api";
import { WIDGETS } from "@/lib/dashboard-layout";
import { NAV } from "@/lib/nav";
import { SETTINGS_SEARCH_TERMS, SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { useSimpleMode } from "@/lib/simple-mode";
import { useTheme } from "@/lib/theme";
import { useDebounced } from "@/lib/use-debounced";
import { cn } from "@/lib/utils";
import { MoneyText } from "./money";

import { trl } from "@/lib/i18n";
interface Hit {
  type: string;
  id: string;
  title: string;
  subtitle?: string;
  amountMinor?: string;
  currency?: string;
  link: string;
  /** an action that is not a page: run it instead of going to `link` */
  run?: () => void;
}

const TYPE: Record<string, { label: string; icon: LucideIcon }> = {
  action: { label: "Quick actions", icon: Sparkles },
  page: { label: "Pages", icon: Search },
  transaction: { label: "Transactions", icon: Receipt },
  account: { label: "Accounts", icon: Landmark },
  bill: { label: "Bills and subscriptions", icon: CalendarClock },
  goal: { label: "Goals", icon: Target },
  person: { label: "Family", icon: UserRound },
  similar: { label: "Similar by meaning", icon: Sparkles },
  document: { label: "Documents", icon: FileText },
  merchant: { label: "Payees", icon: Store },
  category: { label: "Categories", icon: Tags },
  property: { label: "Properties", icon: Building2 },
  holding: { label: "Gold, bonds and deposits", icon: Coins },
  policy: { label: "Policies", icon: ShieldCheck },
  fund: { label: "Sinking funds", icon: PiggyBank },
  pending: { label: "Owed and due", icon: HandCoins },
  pot: { label: "Pots", icon: Target },
  setting: { label: "Settings", icon: SlidersHorizontal },
  metric: { label: "Dashboard numbers and cards", icon: Coins },
};

export interface GlobalSearchHandle {
  focus: () => void;
}

/**
 * The search bar in the top bar: pages by name, then your own data (transactions, accounts, bills, goals,
 * people, documents, payees, categories). A real combobox: arrow keys move, Enter opens, Escape closes.
 * Results come from the server already filtered to what this person may see.
 */
export const GlobalSearch = forwardRef<GlobalSearchHandle, { onLogout: () => void }>(function GlobalSearch(
  { onLogout },
  ref,
) {
  const navigate = useNavigate();
  const { setChoice, resolved } = useTheme();
  const { simple } = useSimpleMode();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useImperativeHandle(ref, () => ({
    focus: () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
  }));

  const term = q.trim();
  const debounced = useDebounced(term, 180);
  const remote = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => api<{ results: Hit[] }>("/api/search", { query: { q: debounced } }),
    enabled: debounced.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  const semanticOn = useQuery({
    queryKey: ["embeddings-status"],
    queryFn: () => api<{ enabled: boolean }>("/api/embeddings/status"),
    staleTime: 10 * 60_000,
  });
  const keywordTx = (remote.data?.results ?? []).filter((r) => r.type === "transaction").length;
  const similar = useQuery({
    queryKey: ["search-semantic", debounced],
    queryFn: () => api<{ results: Hit[] }>("/api/search/semantic", { query: { q: debounced } }),
    enabled:
      debounced.length >= 3 && semanticOn.data?.enabled === true && !remote.isFetching && keywordTx < 4,
    staleTime: 60_000,
  });

  const lower = term.toLowerCase();
  const pages: Hit[] = NAV.filter((n) => !(simple && n.advanced))
    .filter((n) => (lower ? n.label.toLowerCase().includes(lower) : false))
    .slice(0, 4)
    .map((n) => ({ type: "page", id: n.to, title: n.label, link: n.to }));
  const settings: Hit[] = SETTINGS_SECTIONS.filter(([id, label]) =>
    lower ? `${label} ${SETTINGS_SEARCH_TERMS[id]}`.toLowerCase().includes(lower) : false,
  ).map(([id, label]) => ({
    type: "setting",
    id,
    title: label,
    subtitle: "Open this settings section",
    link: `/settings#${id}`,
  }));
  const metrics: Hit[] = WIDGETS.filter((widget) =>
    lower ? `${widget.title} ${widget.description} ${widget.id}`.toLowerCase().includes(lower) : false,
  ).map((widget) => ({
    type: "metric",
    id: widget.id,
    title: widget.title,
    subtitle: widget.description,
    link: `/#dashboard-${widget.id}`,
  }));
  const shortcuts: Hit[] =
    term.length === 0
      ? [
          {
            type: "action",
            id: "add",
            title: "Add a transaction",
            subtitle: "Enter money in or money out · Ctrl N",
            link: "/transactions?new=1",
          },
          {
            type: "action",
            id: "import",
            title: "Import a file or statement",
            subtitle: "Excel, CSV and supported finance formats · Ctrl I",
            link: "/import",
          },
          {
            type: "action",
            id: "scan",
            title: "Scan or photograph a document",
            subtitle: "Use OCR to read a bill or receipt · Ctrl Alt I",
            link: "/scan",
          },
          {
            type: "action",
            id: "assistant",
            title: "Ask the assistant",
            subtitle: "Ctrl Shift A",
            link: "/assistant",
          },
        ]
      : [];
  // things to do rather than places to go; typed words narrow them, like the pages
  const doers: Hit[] = [
    {
      type: "action",
      id: "export",
      title: "Export transactions (CSV)",
      link: "",
      run: () => void download("/api/export/transactions.csv", "financer-transactions.csv"),
    },
    {
      type: "action",
      id: "theme",
      title: resolved === "dark" ? "Switch to light mode" : "Switch to dark mode",
      link: "",
      run: () => setChoice(resolved === "dark" ? "light" : "dark"),
    },
    { type: "action", id: "signout", title: "Sign out", link: "", run: onLogout },
  ].filter((h) => (lower ? h.title.toLowerCase().includes(lower) : false));
  const data = term.length >= 2 ? (remote.data?.results ?? []) : [];
  const seen = new Set(data.map((d) => d.id));
  const meaning: Hit[] =
    term.length >= 3
      ? (similar.data?.results ?? []).filter((h) => !seen.has(h.id)).map((h) => ({ ...h, type: "similar" }))
      : [];
  const rows = [...shortcuts, ...pages, ...doers, ...settings, ...metrics, ...data, ...meaning];

  // keep the highlighted row valid as results change
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on each new result set on purpose
  useEffect(() => setActive(0), [rows.length, term]);

  function choose(hit: Hit) {
    setOpen(false);
    setQ("");
    inputRef.current?.blur();
    if (hit.run) hit.run();
    else navigate(hit.link);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, Math.max(rows.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      const hit = rows[active];
      if (hit) {
        e.preventDefault();
        choose(hit);
      } else if (term.length >= 2) {
        // nothing matched by name: fall back to the full transaction search
        e.preventDefault();
        setOpen(false);
        navigate(`/transactions?q=${encodeURIComponent(term)}`);
      }
    }
  }

  const showPanel = open;
  let lastGroup = "";

  return (
    <div
      ref={boxRef}
      className="relative w-full max-w-xl"
      role="search"
      onBlur={(e) => {
        if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label={trl("Search everything")}
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showPanel && rows[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={trl("Search transactions, accounts, bills…")}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        data-testid="global-search"
        className="min-h-10 w-full rounded-md border border-input bg-card pl-9 pr-14 text-base text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/40 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground sm:block">
        Ctrl K
      </kbd>

      {showPanel ? (
        <div className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-[70vh] overflow-y-auto rounded-lg border border-border bg-card p-1.5 shadow-pop animate-pop-in">
          <div id={listId} role="listbox" aria-label={trl("Search results")}>
            {rows.map((hit, i) => {
              const meta = TYPE[hit.type] ?? TYPE.page;
              const Icon = meta?.icon ?? Search;
              const header = meta && meta.label !== lastGroup ? meta.label : null;
              if (meta) lastGroup = meta.label;
              return (
                <div key={`${hit.type}:${hit.id}`} role="presentation">
                  {header ? (
                    <p className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">{header}</p>
                  ) : null}
                  <div
                    id={`${listId}-${i}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === active}
                    // mousedown, not click: the input must not lose focus first or the panel closes
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(hit);
                    }}
                    onMouseMove={() => setActive(i)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-sm",
                      i === active ? "bg-accent" : "",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{hit.title}</span>
                      {hit.subtitle ? (
                        <span className="block truncate text-xs text-muted-foreground">{hit.subtitle}</span>
                      ) : null}
                    </span>
                    {hit.amountMinor && hit.currency ? (
                      <MoneyText minor={hit.amountMinor} currency={hit.currency} tone="plain" />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
          {rows.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground" role="status">
              {term.length < 2
                ? "Type to search your records, or choose an action above."
                : remote.isFetching
                  ? "Searching…"
                  : `Nothing matches "${term}". Try a payee, an account, or an amount like 4,500.`}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
