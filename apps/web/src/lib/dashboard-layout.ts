import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export type WidgetGroup = "charts" | "numbers";
export type WidgetSize = "s" | "m" | "l";

export interface WidgetDef {
  id: string;
  title: string;
  description: string;
  group: WidgetGroup;
  defaultSize: WidgetSize;
  defaultOn: boolean;
}

/** Everything the dashboard can show. New entries appear for people with a saved layout, switched off or on as declared. */
export const WIDGETS: WidgetDef[] = [
  // numbers, lists and notes
  {
    id: "getting-started",
    title: "Guides",
    description: "Short guides that tick themselves as you go, until you have done them all.",
    group: "numbers",
    defaultSize: "l",
    defaultOn: true,
  },
  {
    id: "left-to-spend",
    title: "Left to spend",
    description: "What is still free this month, after bills.",
    group: "numbers",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "kpi-networth",
    title: "Net worth",
    description: "Everything you own less everything you owe.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: true,
  },
  {
    id: "kpi-received",
    title: "Received this month",
    description: "Money that came in.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: true,
  },
  {
    id: "kpi-spent",
    title: "Spent this month",
    description: "Money that went out.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: true,
  },
  {
    id: "kpi-saved",
    title: "Saved this month",
    description: "Received less spent, with the share of income.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: true,
  },
  {
    id: "kpi-savings-rate",
    title: "Savings rate",
    description: "The share of this month's income you kept.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: false,
  },
  {
    id: "kpi-due-week",
    title: "Due in 7 days",
    description: "Bills and instalments falling due this week.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: false,
  },
  {
    id: "kpi-overdue",
    title: "Overdue",
    description: "Bills past their due date.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: false,
  },
  {
    id: "kpi-uncategorised",
    title: "Needs a category",
    description: "Transactions waiting to be sorted.",
    group: "numbers",
    defaultSize: "s",
    defaultOn: false,
  },
  {
    id: "coming-up",
    title: "Coming up",
    description: "What is due in 7, 30 or 60 days.",
    group: "numbers",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "insights",
    title: "Insights",
    description: "What stands out this month, with the reason.",
    group: "numbers",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "pending",
    title: "Pending money",
    description: "What is owed to you and by you.",
    group: "numbers",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "sinking-funds",
    title: "Sinking funds",
    description: "Progress towards costs you know are coming.",
    group: "numbers",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "accounts",
    title: "Accounts",
    description: "Each account and its balance.",
    group: "numbers",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "latest-activity",
    title: "Latest activity",
    description: "Your most recent transactions.",
    group: "numbers",
    defaultSize: "m",
    defaultOn: true,
  },
  // charts
  {
    id: "cashflow-chart",
    title: "Money in and out",
    description: "Income against spending, month by month.",
    group: "charts",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "spending-donut",
    title: "Where it went",
    description: "This month's spending by category.",
    group: "charts",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "networth-mix",
    title: "What you own",
    description: "Your assets by kind, as a ring.",
    group: "charts",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "networth-history",
    title: "Net worth over time",
    description: "What you were worth at the end of each month.",
    group: "charts",
    defaultSize: "m",
    defaultOn: true,
  },
  {
    id: "flow-sankey",
    title: "Where the money flowed",
    description: "What came in and where it went or stayed.",
    group: "charts",
    defaultSize: "l",
    defaultOn: true,
  },
];

export interface DashboardLayout {
  v: 1;
  /** every widget id, in the order shown */
  order: string[];
  hidden: string[];
  sizes: Record<string, WidgetSize>;
}

export const DEFAULT_ORDER = [
  "getting-started",
  // the four headline figures share one row, so no card is stretched to the height of a long list beside it
  "kpi-networth",
  "kpi-received",
  "kpi-spent",
  "kpi-saved",
  "left-to-spend",
  "pending",
  "coming-up",
  "kpi-savings-rate",
  "kpi-due-week",
  "kpi-overdue",
  "kpi-uncategorised",
  "insights",
  "sinking-funds",
  "cashflow-chart",
  "spending-donut",
  "networth-mix",
  "networth-history",
  "flow-sankey",
  "accounts",
  "latest-activity",
];

export function defaultLayout(): DashboardLayout {
  return {
    v: 1,
    order: [...DEFAULT_ORDER],
    hidden: WIDGETS.filter((w) => !w.defaultOn).map((w) => w.id),
    sizes: {},
  };
}

const KNOWN = new Set(WIDGETS.map((w) => w.id));

/** A stored layout made safe: unknown ids dropped, widgets added since it was saved appended in their default state. */
export function normalise(raw: unknown): DashboardLayout {
  const base = defaultLayout();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<DashboardLayout>;
  const order = (Array.isArray(r.order) ? r.order : []).filter(
    (id): id is string => typeof id === "string" && KNOWN.has(id),
  );
  const seen = new Set(order);
  const added = DEFAULT_ORDER.filter((id) => !seen.has(id));
  const hidden = new Set((Array.isArray(r.hidden) ? r.hidden : []).filter((id) => KNOWN.has(id)));
  // anything new to this person starts in its default state
  for (const id of added) if (WIDGETS.find((w) => w.id === id && !w.defaultOn)) hidden.add(id);
  const sizes: Record<string, WidgetSize> = {};
  for (const [id, s] of Object.entries(r.sizes ?? {}))
    if (KNOWN.has(id) && (s === "s" || s === "m" || s === "l")) sizes[id] = s;
  return { v: 1, order: [...order, ...added], hidden: [...hidden], sizes };
}

export function widgetSize(layout: DashboardLayout, id: string): WidgetSize {
  return layout.sizes[id] ?? WIDGETS.find((w) => w.id === id)?.defaultSize ?? "m";
}

/**
 * Widget widths follow the space the dashboard actually has (a container query), not the screen: with a side
 * panel open the page is narrower, and the cards re-flow instead of squeezing.
 */
export const SIZE_CLASS: Record<WidgetSize, string> = {
  s: "col-span-6 @3xl:col-span-3",
  m: "col-span-12 @3xl:col-span-6",
  l: "col-span-12",
};

const KEY = ["preference", "dashboard.layout"] as const;

/** The person's own layout, kept on the server so it follows them to every device. */
export function useDashboardLayout() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () =>
      normalise((await api<{ value: unknown }>("/api/preferences/dashboard.layout")).value),
    staleTime: 5 * 60_000,
  });
  const save = useMutation({
    mutationFn: (layout: DashboardLayout) =>
      api("/api/preferences/dashboard.layout", { method: "PUT", body: { value: layout } }),
    onMutate: async (layout) => {
      await qc.cancelQueries({ queryKey: KEY });
      qc.setQueryData(KEY, layout);
    },
    onError: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const reset = useMutation({
    mutationFn: () => api("/api/preferences/dashboard.layout", { method: "DELETE" }),
    onMutate: () => qc.setQueryData(KEY, defaultLayout()),
    onError: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  return {
    layout: q.data ?? defaultLayout(),
    isLoading: q.isPending,
    save: save.mutate,
    reset: reset.mutate,
  };
}
