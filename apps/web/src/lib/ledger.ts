import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "./api";
import { errorMessage } from "./queries";

/** Read one ledger register (properties, holdings, policies, sinking-funds, pending). */
export function useLedger<T>(register: string) {
  return useQuery({
    queryKey: ["ledger", register],
    queryFn: () => api<T>(`/api/ledger/${register}`),
  });
}

/** Everything a register changes can move the home screen and the alerts, so refresh those too. */
export function useLedgerWrites(register: string) {
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all(["ledger", "home", "notifications"].map((k) => qc.invalidateQueries({ queryKey: [k] }))).then(
      () => undefined,
    );
  const base = `/api/ledger/${register}`;
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ id: string }>(base, { method: "POST", body }),
    onSuccess: refresh,
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`${base}/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`${base}/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh();
      toast.success("Removed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  /** A POST to a sub-path of one record: /{id}/{action}. */
  const action = useMutation({
    mutationFn: ({ id, path, body }: { id: string; path: string; body: Record<string, unknown> }) =>
      api(`${base}/${id}/${path}`, { method: "POST", body }),
    onSuccess: refresh,
  });
  return { create, patch, remove, action, refresh };
}
