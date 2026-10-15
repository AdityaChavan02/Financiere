import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { AppShell } from "./components/AppShell";
import { Skeleton } from "./components/ui/card";
import { onUnauthorized } from "./lib/api";
import { useMe } from "./lib/queries";
import { JoinPage, LoginPage, ResetPage, SetupPage } from "./pages/Auth";

// Pages load on demand so the first screen is small and fast.
const DashboardPage = lazy(() => import("./pages/Dashboard").then((m) => ({ default: m.DashboardPage })));
const TransactionsPage = lazy(() =>
  import("./pages/Transactions").then((m) => ({ default: m.TransactionsPage })),
);
const AccountsPage = lazy(() => import("./pages/Accounts").then((m) => ({ default: m.AccountsPage })));
const ImportPage = lazy(() => import("./pages/Import").then((m) => ({ default: m.ImportPage })));
const CategoriesPage = lazy(() => import("./pages/Categories").then((m) => ({ default: m.CategoriesPage })));
const BudgetsPage = lazy(() => import("./pages/Budgets").then((m) => ({ default: m.BudgetsPage })));
const ReportsPage = lazy(() => import("./pages/Reports").then((m) => ({ default: m.ReportsPage })));
const PeoplePage = lazy(() => import("./pages/People").then((m) => ({ default: m.PeoplePage })));
const PersonPage = lazy(() => import("./pages/Person").then((m) => ({ default: m.PersonPage })));
const DocumentsPage = lazy(() => import("./pages/Documents").then((m) => ({ default: m.DocumentsPage })));
const BusinessListPage = lazy(() =>
  import("./pages/Business").then((m) => ({ default: m.BusinessListPage })),
);
const BusinessBooksPage = lazy(() =>
  import("./pages/BusinessBooks").then((m) => ({ default: m.BusinessBooksPage })),
);
const OrganisePage = lazy(() => import("./pages/Organise").then((m) => ({ default: m.OrganisePage })));
const GoalsPage = lazy(() => import("./pages/Goals").then((m) => ({ default: m.GoalsPage })));
const BillsPage = lazy(() => import("./pages/Bills").then((m) => ({ default: m.BillsPage })));
const RulesPage = lazy(() => import("./pages/Rules").then((m) => ({ default: m.RulesPage })));
const InvestmentsPage = lazy(() =>
  import("./pages/Investments").then((m) => ({ default: m.InvestmentsPage })),
);
const SettingsPage = lazy(() => import("./pages/Settings").then((m) => ({ default: m.SettingsPage })));

function PageFallback() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

/** Everything inside requires a session; unknown or expired -> the sign-in page, returning here after. */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const location = useLocation();
  const qc = useQueryClient();
  useEffect(() => onUnauthorized(() => void qc.invalidateQueries({ queryKey: ["me"] })), [qc]);

  if (me.isPending) {
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading">
        <Skeleton className="h-10 w-40" />
      </div>
    );
  }
  if (me.isError || !me.data) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/setup" element={<SetupPage />} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/reset" element={<ResetPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route
          index
          element={
            <Lazy>
              <DashboardPage />
            </Lazy>
          }
        />
        <Route
          path="transactions"
          element={
            <Lazy>
              <TransactionsPage />
            </Lazy>
          }
        />
        <Route
          path="accounts"
          element={
            <Lazy>
              <AccountsPage />
            </Lazy>
          }
        />
        <Route
          path="budgets"
          element={
            <Lazy>
              <BudgetsPage />
            </Lazy>
          }
        />
        <Route
          path="reports"
          element={
            <Lazy>
              <ReportsPage />
            </Lazy>
          }
        />
        <Route
          path="import"
          element={
            <Lazy>
              <ImportPage />
            </Lazy>
          }
        />
        <Route
          path="categories"
          element={
            <Lazy>
              <CategoriesPage />
            </Lazy>
          }
        />
        <Route
          path="people"
          element={
            <Lazy>
              <PeoplePage />
            </Lazy>
          }
        />
        <Route
          path="people/:id"
          element={
            <Lazy>
              <PersonPage />
            </Lazy>
          }
        />
        <Route
          path="documents"
          element={
            <Lazy>
              <DocumentsPage />
            </Lazy>
          }
        />
        <Route
          path="business"
          element={
            <Lazy>
              <BusinessListPage />
            </Lazy>
          }
        />
        <Route
          path="business/:id"
          element={
            <Lazy>
              <BusinessBooksPage />
            </Lazy>
          }
        />
        <Route
          path="investments"
          element={
            <Lazy>
              <InvestmentsPage />
            </Lazy>
          }
        />
        <Route
          path="goals"
          element={
            <Lazy>
              <GoalsPage />
            </Lazy>
          }
        />
        <Route
          path="bills"
          element={
            <Lazy>
              <BillsPage />
            </Lazy>
          }
        />
        <Route
          path="rules"
          element={
            <Lazy>
              <RulesPage />
            </Lazy>
          }
        />
        <Route
          path="organise"
          element={
            <Lazy>
              <OrganisePage />
            </Lazy>
          }
        />
        <Route
          path="settings"
          element={
            <Lazy>
              <SettingsPage />
            </Lazy>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function Lazy({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>;
}
