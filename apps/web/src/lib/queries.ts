/** Server state: React Query hooks. Mutations invalidate exactly what they change. */
import { setFormatLocale } from "@financer/core";
import { type QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Home } from "../components/home/HomeBlocks";
import { ApiError, api } from "./api";
import type {
  Account,
  BudgetLine,
  Category,
  Dashboard,
  DocumentItem,
  ImportBatch,
  Me,
  Merchant,
  Person,
  PersonDetails,
  Rule,
  Tag,
  Transaction,
} from "./types";

export const qk = {
  me: ["me"] as const,
  authStatus: ["auth-status"] as const,
  accounts: ["accounts"] as const,
  categories: ["categories"] as const,
  rules: ["rules"] as const,
  tags: ["tags"] as const,
  merchants: ["merchants"] as const,
  dashboard: (months: number) => ["dashboard", months] as const,
  transactions: (filters: object) => ["transactions", filters] as const,
  budgets: (month: string) => ["budgets", month] as const,
  batches: ["import-batches"] as const,
  people: ["people"] as const,
  person: (id: string) => ["person", id] as const,
  documents: (personId?: string) => ["documents", personId ?? "all"] as const,
  userPreferences: ["user-preferences"] as const,
};

export interface UserPreferences {
  assistantName: string;
  assistantPersonality: string;
  assistantTone: "gentle" | "balanced" | "direct";
  /** The screen language this person chose, kept on their profile so it follows them to another device. */
  language: string | null;
  setup: {
    banks: string[];
    bankAccounts: Record<string, string[]>;
    trackedAreas: string[];
    goal: string;
    tone: "gentle" | "balanced" | "direct";
    frequentCategories: string[];
    categoryExamples: { merchant: string; category: string }[];
  } | null;
}

export function useUserPreferences() {
  return useQuery({
    queryKey: qk.userPreferences,
    queryFn: () => api<{ preferences: UserPreferences }>("/api/user-preferences").then((r) => r.preferences),
    staleTime: 60_000,
  });
}

/** After any change to money data, everything derived from it must refetch. */
export function invalidateMoney(qc: QueryClient): Promise<void> {
  return Promise.all(
    [
      "accounts",
      "transactions",
      "dashboard",
      "budgets",
      "categories",
      "import-batches",
      "tags",
      "merchants",
      "fx",
      "goals",
      "investments",
      "securities",
      "bills",
      "loan",
      "valuations",
      "notifications",
      "home",
    ].map((k) => qc.invalidateQueries({ queryKey: [k] })),
  ).then(() => undefined);
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}

export const meQuery = queryOptions({
  queryKey: qk.me,
  queryFn: async () => {
    const me = await api<Me>("/api/auth/me");
    // number and date formats follow the household's own choice from now on
    setFormatLocale(me.household.locale);
    return me;
  },
  retry: false,
  staleTime: 5 * 60_000,
});

export function useMe() {
  return useQuery(meQuery);
}

/** The household's rules of thumb (rates offered on invoices, thresholds...), defaults filled in. */
export function useHouseholdSettings() {
  return useQuery({
    queryKey: ["household-settings"],
    queryFn: () =>
      api<{ settings: Record<string, unknown>; defaults: Record<string, unknown> }>("/api/settings"),
    staleTime: 5 * 60_000,
  });
}

export function useAuthStatus() {
  return useQuery({
    queryKey: qk.authStatus,
    queryFn: () =>
      api<{
        needsSetup: boolean;
        registrationOpen: boolean;
        registrationMode?: "first" | "open" | "closed";
        product?: { name: string };
        desktop?: boolean;
      }>("/api/auth/status"),
    staleTime: 60_000,
  });
}

// Query definitions are shared with the early loader (lib/prefetch.ts), so what it fetches is what the screen reads.
export const accountsQuery = queryOptions({
  queryKey: qk.accounts,
  queryFn: async () => (await api<{ accounts: Account[] }>("/api/accounts")).accounts,
});
export const categoriesQuery = queryOptions({
  queryKey: qk.categories,
  queryFn: async () => (await api<{ categories: Category[] }>("/api/categories")).categories,
});
export const dashboardQuery = (months = 6) =>
  queryOptions({
    queryKey: qk.dashboard(months),
    queryFn: () => api<Dashboard>("/api/reports/dashboard", { query: { months } }),
  });
export const homeQuery = queryOptions({ queryKey: ["home"], queryFn: () => api<Home>("/api/home") });

export function useAccounts() {
  return useQuery(accountsQuery);
}

export function useCategories() {
  return useQuery(categoriesQuery);
}

export function useTags() {
  return useQuery({
    queryKey: qk.tags,
    queryFn: async () => (await api<{ tags: Tag[] }>("/api/tags")).tags,
  });
}

export function useMerchants() {
  return useQuery({
    queryKey: qk.merchants,
    queryFn: async () => (await api<{ merchants: Merchant[] }>("/api/merchants")).merchants,
  });
}

export function useRules() {
  return useQuery({
    queryKey: qk.rules,
    queryFn: async () => (await api<{ rules: Rule[] }>("/api/rules")).rules,
  });
}

export function useDashboard(months = 6) {
  return useQuery(dashboardQuery(months));
}

export function useBudgets(month: string) {
  return useQuery({
    queryKey: qk.budgets(month),
    queryFn: async () => (await api<{ lines: BudgetLine[] }>("/api/budgets", { query: { month } })).lines,
  });
}

export function useImportBatches() {
  return useQuery({
    queryKey: qk.batches,
    queryFn: async () => (await api<{ batches: ImportBatch[] }>("/api/import/batches")).batches,
  });
}

export type ContinuityLink =
  | { kind: "joined"; before: string; after: string; proven: boolean; message: string | null }
  | { kind: "gap"; before: string; after: string; from: string; to: string; days: number; message: string | null }
  | { kind: "overlap"; before: string; after: string; days: number; message: string | null }
  | {
      kind: "balance-break";
      before: string;
      after: string;
      expectedMinor: string;
      statedMinor: string;
      message: string | null;
    };

export interface Continuity {
  links: ContinuityLink[];
  unplaced: string[];
  coveredFrom: string | null;
  coveredTo: string | null;
  unverifiedCount: number;
}

/** How the statements of one account join up in time. Empty until an account is chosen. */
export function useContinuity(accountId: string | undefined) {
  return useQuery({
    queryKey: [...qk.batches, "continuity", accountId ?? ""],
    enabled: Boolean(accountId),
    queryFn: () => api<Continuity>(`/api/import/continuity?accountId=${accountId}`),
  });
}

export interface TxFilters {
  accountId?: string;
  categoryId?: string;
  from?: string;
  to?: string;
  q?: string;
}

export async function fetchTransactions(filters: TxFilters, cursor?: string, limit = 50) {
  return api<{ transactions: Transaction[]; nextCursor: string | null }>("/api/transactions", {
    query: { ...filters, cursor, limit },
  });
}

/** A mutation that toasts the server's message on failure and refreshes money data on success. */
export function useMoneyMutation<TInput, TOutput = unknown>(
  fn: (input: TInput) => Promise<TOutput>,
  opts: { success?: string; extraInvalidate?: string[] } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (data) => {
      await invalidateMoney(qc);
      for (const k of opts.extraInvalidate ?? []) await qc.invalidateQueries({ queryKey: [k] });
      // choosing a category also moved the rest of that payee: say so, with the way back
      if (announceCarried(data, qc)) return;
      if (opts.success) toast.success(opts.success);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

/**
 * When the server says a category choice also carried to other payments of the same payee, shows one message with an Undo. Returns
 * whether it did, so the caller does not add a second message.
 */
export function announceCarried(data: unknown, qc: QueryClient): boolean {
  const r = data as { alsoChanged?: number; batchId?: string | null; label?: string } | null;
  if (!r || !r.alsoChanged || !r.batchId) return false;
  const batchId = r.batchId;
  const who = r.label ? ` to ${r.label}` : "";
  toast(`Also put ${r.alsoChanged} other payment${r.alsoChanged === 1 ? "" : "s"}${who} in that category.`, {
    duration: 12_000,
    action: {
      label: "Undo",
      onClick: () => {
        void api("/api/transactions/similar/undo", { method: "POST", body: { batchId } })
          .then(() => invalidateMoney(qc))
          .then(() => toast.success("Put back as they were"))
          .catch((e) => toast.error(errorMessage(e)));
      },
    },
  });
  return true;
}

export function usePeople() {
  return useQuery({
    queryKey: qk.people,
    queryFn: async () => (await api<{ people: Person[] }>("/api/people")).people,
  });
}

export function usePerson(id: string | undefined) {
  return useQuery({
    queryKey: qk.person(id ?? ""),
    enabled: !!id,
    queryFn: () =>
      api<{
        person: Person;
        details: PersonDetails | null;
        accounts: { id: string; name: string; kind: string; currency: string; balanceMinor: string }[];
      }>(`/api/people/${id}`),
  });
}

export function useDocuments(personId?: string, scope: { propertyId?: string; accountId?: string } = {}) {
  return useQuery({
    queryKey: [...qk.documents(personId), scope.propertyId ?? "", scope.accountId ?? ""],
    queryFn: async () =>
      (
        await api<{ documents: DocumentItem[] }>("/api/documents", {
          query: { personId, propertyId: scope.propertyId, accountId: scope.accountId },
        })
      ).documents,
  });
}

/** A mutation for family data: toasts the server's message on failure, refreshes people/documents on success. */
export function useFamilyMutation<TInput, TOutput = unknown>(
  fn: (input: TInput) => Promise<TOutput>,
  success?: string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(
        ["people", "person", "documents", "accounts"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
      );
      if (success) toast.success(success);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}
