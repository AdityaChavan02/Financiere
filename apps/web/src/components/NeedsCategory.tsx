import { useQuery } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { CategorySelect } from "@/components/CategorySelect";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { api } from "@/lib/api";
import { fmt } from "@/lib/money";
import { errorMessage, useMe, useMoneyMutation } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface WorklistGroup {
  merchantKey: string;
  label: string;
  count: number;
  totalMinor: string;
  outMinor: string;
  ids: string[];
  truncated: boolean;
  suggestion: { categoryName: string; why: string } | null;
}
interface Worklist {
  groups: WorklistGroup[];
  uncategorisedCount: number;
  snoozed: number;
}

const KEY = "needs-category";

/**
 * The transactions that still have no category, grouped by payee and ranked by the rupees at stake. One choice clears
 * a whole payee, and the choice is remembered for the next time that payee appears.
 */
export function NeedsCategory() {
  const me = useMe();
  const currency = me.data?.household.currency ?? "INR";
  const list = useQuery({
    queryKey: [KEY],
    queryFn: () => api<Worklist>("/api/transactions/needs-category"),
  });

  const assign = useMoneyMutation(
    async (input: { ids: string[]; categoryId: string }) =>
      api<{ updated: number }>("/api/transactions/bulk-categorize", { method: "POST", body: input }),
    { extraInvalidate: [KEY], success: "Categorised" },
  );
  const useSuggestion = useMoneyMutation(
    async (input: { ids: string[]; categoryName: string }) => {
      const { categoryId } = await api<{ categoryId: string }>("/api/transactions/needs-category/resolve", {
        method: "POST",
        body: { categoryName: input.categoryName },
      });
      return api<{ updated: number }>("/api/transactions/bulk-categorize", {
        method: "POST",
        body: { ids: input.ids, categoryId },
      });
    },
    { extraInvalidate: [KEY], success: "Categorised" },
  );
  const snooze = useMoneyMutation(
    (merchantKey: string) =>
      api("/api/transactions/needs-category/snooze", { method: "POST", body: { merchantKey, days: 14 } }),
    { extraInvalidate: [KEY] },
  );

  const groups = list.data?.groups ?? [];

  return (
    <Card className="mb-6">
      <CardHeader
        title={trl("Needs a category")}
        description={
          list.data
            ? list.data.uncategorisedCount === 0
              ? "Every transaction has a category."
              : `${list.data.uncategorisedCount} transaction${list.data.uncategorisedCount === 1 ? "" : "s"} without a category, grouped by payee and ranked by the amount at stake.`
            : "Checking your transactions…"
        }
      />
      <CardBody>
        {list.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(list.error)}
          </p>
        ) : null}
        {list.data && groups.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="size-4" aria-hidden="true" /> Nothing needs a category right now.
          </p>
        ) : null}
        <ul className="divide-y divide-border">
          {groups.map((g) => {
            const kinds = BigInt(g.outMinor) > 0n ? (["expense"] as const) : (["income"] as const);
            return (
              <li key={g.merchantKey} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{g.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {g.count} transaction{g.count === 1 ? "" : "s"} · {fmt(g.totalMinor, currency)} at stake
                    {g.truncated ? " (showing the most recent; the rest follow once these are done)" : ""}
                  </p>
                  {g.suggestion ? (
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        Looks like <strong className="font-medium text-foreground">{g.suggestion.categoryName}</strong>:{" "}
                        {g.suggestion.why}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={useSuggestion.isPending}
                        onClick={() =>
                          useSuggestion.mutate({ ids: g.ids, categoryName: g.suggestion?.categoryName ?? "" })
                        }
                      >
                        Use it for all {g.count}
                      </Button>
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <CategorySelect
                    aria-label={`Category for ${g.label}`}
                    value=""
                    kinds={[...kinds]}
                    placeholder={trl("Choose a category")}
                    disabled={assign.isPending}
                    onValueChange={(categoryId) => {
                      if (categoryId) assign.mutate({ ids: g.ids, categoryId });
                    }}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Ask me about ${g.label} later`}
                    onClick={() => snooze.mutate(g.merchantKey)}
                  >
                    {trl("Later")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
