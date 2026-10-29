import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { AppShell } from "./components/AppShell";
import { Skeleton } from "./components/ui/card";
import { ApiError, onUnauthorized } from "./lib/api";
import { useLanguage } from "./lib/i18n";
import { clearSavedCache } from "./lib/persist";
import { useMe } from "./lib/queries";
import { load } from "./lib/route-chunks";
import { JoinPage, LoginPage, ResetPage, SetupPage } from "./pages/Auth";
import { OnboardingPage } from "./pages/Onboarding";

import { trl } from "@/lib/i18n";
// Pages load on demand so the first screen is small; the loaders live in lib/route-chunks so they can also run early.
const DashboardPage = lazy(load.dashboard);
const TransactionsPage = lazy(load.transactions);
const AccountsPage = lazy(load.accounts);
const ScanPage = lazy(load.scan);
const ImportPage = lazy(load.import);
const CategoriesPage = lazy(load.categories);
const ReportsPage = lazy(load.reports);
const PeoplePage = lazy(load.people);
const PersonPage = lazy(load.person);
const DocumentsPage = lazy(load.documents);
const BusinessListPage = lazy(load.businessList);
const BusinessBooksPage = lazy(load.businessBooks);
const OrganisePage = lazy(load.organise);
const PropertiesPage = lazy(load.properties);
const HoldingsPage = lazy(load.holdings);
const PoliciesPage = lazy(load.policies);
const AssistantPage = lazy(load.assistant);
const InsightsPage = lazy(load.insights);
const AlertsPage = lazy(load.alerts);
const BoardPage = lazy(load.board);
const PlanPage = lazy(load.plan);
const BillsPage = lazy(load.bills);
const RulesPage = lazy(load.rules);
const InvestmentsPage = lazy(load.investments);
const SettingsPage = lazy(load.settings);

function PageFallback() {
  return (
    <div className="space-y-4" role="status" aria-label={trl("Loading")}>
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
  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (!signedOut) return;
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
    void clearSavedCache();
  }, [signedOut, qc]);

  if (me.isPending) {
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-label={trl("Loading")}>
        <Skeleton className="h-10 w-40" />
      </div>
    );
  }
  // Saved data lets the app open at once, even with no connection. Only the server saying "not signed in" sends
  // someone to the sign-in page, and when it does nothing of theirs may stay on this device.
  if (!me.data || signedOut) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}

/** New registrations complete setup first; accounts created before the wizard are left undisturbed. */
function RequireOnboarding({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  let needsOnboarding = false;
  try {
    needsOnboarding = localStorage.getItem("financiere.onboarding.pending") === "1";
  } catch {
    /* storage may be blocked; new registrations still navigate directly to /welcome */
  }
  if (needsOnboarding)
    return <Navigate to="/welcome" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

export function App() {
  // the screens are rebuilt when the language changes, so every word is drawn again in the new language
  const language = useLanguage();
  return (
    <Routes key={language}>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/setup" element={<SetupPage />} />
      <Route path="/join" element={<JoinPage />} />
      <Route path="/reset" element={<ResetPage />} />
      <Route
        path="/welcome"
        element={
          <RequireAuth>
            <Lazy>
              <OnboardingPage />
            </Lazy>
          </RequireAuth>
        }
      />
      <Route
        element={
          <RequireAuth>
            <RequireOnboarding>
              <AppShell />
            </RequireOnboarding>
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
        {(
          [
            ["properties", <PropertiesPage key="p" />],
            ["holdings", <HoldingsPage key="h" />],
            ["policies", <PoliciesPage key="o" />],
            ["alerts", <AlertsPage key="a" />],
            ["assistant", <AssistantPage key="as" />],
            ["insights", <InsightsPage key="in" />],
            ["board", <BoardPage key="b" />],
            ["scan", <ScanPage key="sc" />],
          ] as const
        ).map(([path, el]) => (
          <Route key={path} path={path} element={<Lazy>{el}</Lazy>} />
        ))}
        <Route
          path="plan"
          element={
            <Lazy>
              <PlanPage />
            </Lazy>
          }
        />
        <Route path="budgets" element={<Navigate to="/plan?tab=budget" replace />} />
        <Route path="goals" element={<Navigate to="/plan?tab=goals" replace />} />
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
