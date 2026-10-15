import {
  BarChart3,
  Briefcase,
  CalendarClock,
  CandlestickChart,
  FileText,
  FileUp,
  Landmark,
  LayoutDashboard,
  PiggyBank,
  Receipt,
  Settings,
  Store,
  Tags,
  Target,
  Users,
  Workflow,
} from "lucide-react";

/** Sidebar sections, in order. A short name each: people scan these, they do not read them. */
export const NAV_GROUPS = ["Overview", "Money", "Wealth", "Family and business", "Tidy up"] as const;
export type NavGroup = (typeof NAV_GROUPS)[number] | "Account";

/** Primary destinations: used by the sidebar, the mobile tab bar, search and the command palette. */
export const NAV: readonly {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  group: NavGroup;
  end?: boolean;
}[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, group: "Overview" },
  { to: "/transactions", label: "Transactions", icon: Receipt, group: "Money" },
  { to: "/accounts", label: "Accounts", icon: Landmark, group: "Money" },
  { to: "/bills", label: "Bills", icon: CalendarClock, group: "Money" },
  { to: "/budgets", label: "Budgets", icon: PiggyBank, group: "Money" },
  { to: "/goals", label: "Goals", icon: Target, group: "Money" },
  { to: "/investments", label: "Investments", icon: CandlestickChart, group: "Wealth" },
  { to: "/reports", label: "Reports", icon: BarChart3, group: "Wealth" },
  { to: "/people", label: "Family", icon: Users, group: "Family and business" },
  { to: "/documents", label: "Documents", icon: FileText, group: "Family and business" },
  { to: "/business", label: "Business books", icon: Briefcase, group: "Family and business" },
  { to: "/import", label: "Import", icon: FileUp, group: "Tidy up" },
  { to: "/categories", label: "Categories", icon: Tags, group: "Tidy up" },
  { to: "/rules", label: "Rules", icon: Workflow, group: "Tidy up" },
  { to: "/organise", label: "Tags & merchants", icon: Store, group: "Tidy up" },
  { to: "/settings", label: "Settings", icon: Settings, group: "Account" },
];
