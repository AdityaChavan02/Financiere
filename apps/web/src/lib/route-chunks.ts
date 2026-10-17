/**
 * The code behind each screen, in one place, so the router can load it on demand and the app can also load it
 * *early*: the chunk for the page being opened starts downloading the moment the script runs (in parallel with the
 * sign-in check), and the rest are fetched when the browser is idle, so a click never waits for code.
 */
export const load = {
  dashboard: () => import("../pages/Dashboard").then((m) => ({ default: m.DashboardPage })),
  transactions: () => import("../pages/Transactions").then((m) => ({ default: m.TransactionsPage })),
  accounts: () => import("../pages/Accounts").then((m) => ({ default: m.AccountsPage })),
  scan: () => import("../pages/Scan").then((m) => ({ default: m.ScanPage })),
  import: () => import("../pages/Import").then((m) => ({ default: m.ImportPage })),
  categories: () => import("../pages/Categories").then((m) => ({ default: m.CategoriesPage })),
  reports: () => import("../pages/Reports").then((m) => ({ default: m.ReportsPage })),
  people: () => import("../pages/People").then((m) => ({ default: m.PeoplePage })),
  person: () => import("../pages/Person").then((m) => ({ default: m.PersonPage })),
  documents: () => import("../pages/Documents").then((m) => ({ default: m.DocumentsPage })),
  businessList: () => import("../pages/Business").then((m) => ({ default: m.BusinessListPage })),
  businessBooks: () => import("../pages/BusinessBooks").then((m) => ({ default: m.BusinessBooksPage })),
  organise: () => import("../pages/Organise").then((m) => ({ default: m.OrganisePage })),
  properties: () => import("../pages/Properties").then((m) => ({ default: m.PropertiesPage })),
  holdings: () => import("../pages/Holdings").then((m) => ({ default: m.HoldingsPage })),
  policies: () => import("../pages/Policies").then((m) => ({ default: m.PoliciesPage })),
  assistant: () => import("../pages/Assistant").then((m) => ({ default: m.AssistantPage })),
  insights: () => import("../pages/Insights").then((m) => ({ default: m.InsightsPage })),
  alerts: () => import("../pages/Alerts").then((m) => ({ default: m.AlertsPage })),
  board: () => import("../pages/Board").then((m) => ({ default: m.BoardPage })),
  plan: () => import("../pages/Plan").then((m) => ({ default: m.PlanPage })),
  bills: () => import("../pages/Bills").then((m) => ({ default: m.BillsPage })),
  rules: () => import("../pages/Rules").then((m) => ({ default: m.RulesPage })),
  investments: () => import("../pages/Investments").then((m) => ({ default: m.InvestmentsPage })),
  settings: () => import("../pages/Settings").then((m) => ({ default: m.SettingsPage })),
} as const;

/** Path of a screen (the part before any sub-path) to its loader. Screens not listed here are not preloaded. */
const BY_PATH: Record<string, () => Promise<unknown>> = {
  "": load.dashboard,
  transactions: load.transactions,
  accounts: load.accounts,
  scan: load.scan,
  import: load.import,
  categories: load.categories,
  reports: load.reports,
  people: load.people,
  documents: load.documents,
  business: load.businessList,
  organise: load.organise,
  properties: load.properties,
  holdings: load.holdings,
  policies: load.policies,
  assistant: load.assistant,
  insights: load.insights,
  alerts: load.alerts,
  board: load.board,
  plan: load.plan,
  bills: load.bills,
  rules: load.rules,
  investments: load.investments,
  settings: load.settings,
};

/** Start loading the code for the screen at `pathname`. Safe to call many times; a failed load is simply retried later. */
export function preloadRoute(pathname: string): void {
  const first = pathname.split("/")[1] ?? "";
  void BY_PATH[first]?.().catch(() => {});
}

let warmed = false;

/** Do not spend someone's data or a slow link on code they may never open. */
function connectionIsCheap(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
    .connection;
  return !c || (!c.saveData && (c.effectiveType === undefined || c.effectiveType === "4g"));
}

/** When the browser has nothing better to do, fetch every other screen's code so no click waits for it. */
export function preloadAllRoutesWhenIdle(): void {
  if (warmed || !connectionIsCheap()) return;
  warmed = true;
  const run = () => {
    for (const loader of Object.values(BY_PATH)) void loader().catch(() => {});
  };
  if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1500);
}
