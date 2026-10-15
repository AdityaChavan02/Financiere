import {
  BarChart3,
  Briefcase,
  CalendarClock,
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
} from "lucide-react";

/** Primary destinations: used by the sidebar, the mobile tab bar and the command palette. */
export const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/transactions", label: "Transactions", icon: Receipt },
  { to: "/accounts", label: "Accounts", icon: Landmark },
  { to: "/budgets", label: "Budgets", icon: PiggyBank },
  { to: "/goals", label: "Goals", icon: Target },
  { to: "/bills", label: "Bills", icon: CalendarClock },
  { to: "/people", label: "Family", icon: Users },
  { to: "/documents", label: "Documents", icon: FileText },
  { to: "/business", label: "Business books", icon: Briefcase },
  { to: "/reports", label: "Reports", icon: BarChart3 },
  { to: "/import", label: "Import", icon: FileUp },
  { to: "/categories", label: "Categories & rules", icon: Tags },
  { to: "/organise", label: "Tags & merchants", icon: Store },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;
