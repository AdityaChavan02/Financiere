import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

const KEY = ["preference", "terms"] as const;

/** Words people may want in their own voice. Stored per person; the data underneath never changes. */
export interface Terms {
  /** what a smaller target inside a goal is called */
  pot: string;
}

export const POT_NAMES = ["Pot", "Bucket", "Chest", "Envelope", "Jar"] as const;

function plural(word: string): string {
  const w = word.trim();
  if (/(s|x|z|ch|sh)$/i.test(w)) return `${w}es`;
  if (/[^aeiou]y$/i.test(w)) return `${w.slice(0, -1)}ies`;
  return `${w}s`;
}

export function useTerms() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => (await api<{ value: Partial<Terms> | null }>("/api/preferences/terms")).value,
    staleTime: 10 * 60_000,
  });
  const save = useMutation({
    mutationFn: (t: Terms) => api("/api/preferences/terms", { method: "PUT", body: { value: t } }),
    onMutate: (t) => qc.setQueryData(KEY, t),
    onError: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const pot = (q.data?.pot ?? "Pot").trim() || "Pot";
  return {
    pot,
    pots: plural(pot),
    potLower: pot.toLowerCase(),
    potsLower: plural(pot).toLowerCase(),
    setPot: (name: string) => save.mutate({ pot: name.trim().slice(0, 20) || "Pot" }),
  };
}
