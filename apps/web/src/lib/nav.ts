import { BarChart3, FileUp, Landmark, LayoutDashboard, PiggyBank, Receipt, Settings, Tags } from "lucide-react";

/** Primary destinations: used by the sidebar, the mobile tab bar and the command palette. */
export const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/transactions", label: "Transactions", icon: Receipt },
  { to: "/accounts", label: "Accounts", icon: Landmark },
  { to: "/budgets", label: "Budgets", icon: PiggyBank },
  { to: "/reports", label: "Reports", icon: BarChart3 },
  { to: "/import", label: "Import", icon: FileUp },
  { to: "/categories", label: "Categories & rules", icon: Tags },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;
