import type { ImportRow } from "@financer/core";
import { useQuery } from "@tanstack/react-query";
import { CategorySelect } from "@/components/CategorySelect";
import { MoneyText } from "@/components/money";
import { api } from "@/lib/api";
import { trl } from "@/lib/i18n";

interface Group {
  payee: string;
  rows: number;
  totalMinor: string;
  categoryId: string | null;
  by: string;
}

/** What the review says about how a category was chosen. */
function byLabel(by: string): string {
  switch (by) {
    case "learned":
      return trl("you chose this before");
    case "rule":
      return trl("by a rule");
    case "dictionary":
      return trl("known shop");
    case "keyword":
      return trl("by a word in it");
    case "model":
      return trl("a guess, check it");
    default:
      return trl("chosen automatically");
  }
}

/**
 * The category step of the import review: the rows about to be imported, grouped by payee, each with the category the
 * app would give it. A choice made here applies to every row of that payee, is remembered for the next import and is
 * sent with the commit. Nothing is written by looking at this list.
 */
export function ImportCategories({
  accountId,
  rows,
  currency,
  choices,
  onChoose,
}: {
  accountId: string;
  rows: ImportRow[];
  currency: string;
  choices: Record<string, string>;
  onChoose: (payee: string, categoryId: string) => void;
}) {
  const key = [
    "import-category-preview",
    accountId,
    rows.length,
    rows[0]?.line,
    rows[rows.length - 1]?.line,
    rows[0]?.amountMinor.toString(),
  ];
  const preview = useQuery({
    queryKey: key,
    queryFn: () =>
      api<{ groups: Group[]; payees: number }>("/api/import/category-preview", {
        method: "POST",
        body: {
          accountId,
          rows: rows.map((r) => ({
            date: r.date,
            description: r.description,
            reference: r.reference,
            amountMinor: r.amountMinor.toString(),
          })),
        },
      }),
    staleTime: 60_000,
  });
  if (preview.isPending)
    return (
      <div
        className="h-16 animate-pulse rounded-md bg-muted"
        role="status"
        aria-label={trl("Loading categories")}
      />
    );
  if (preview.isError)
    return (
      <p className="text-sm text-muted-foreground">
        {trl("Categories could not be suggested now. They are still chosen automatically when you import.")}
      </p>
    );
  const { groups, payees } = preview.data;
  const open = groups.filter((g) => !g.categoryId && !choices[g.payee]).length;
  return (
    <details className="rounded-md border border-border" open={open > 0}>
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
        {open > 0
          ? trl("Categories: {n} payees still need one", { n: open })
          : trl("Categories: every payee has one. Change any you like")}
      </summary>
      <div className="space-y-2 border-t border-border p-3">
        <p className="text-xs text-muted-foreground">
          {trl(
            "A category you pick applies to every row from that payee and is remembered for your next import.",
          )}
        </p>
        <ul className="divide-y divide-border">
          {groups.map((g) => (
            <li key={g.payee} className="grid gap-2 py-2 sm:grid-cols-[1fr_auto_16rem] sm:items-center">
              <span className="min-w-0 truncate text-sm" title={g.payee}>
                {g.payee}
              </span>
              <span className="text-xs text-muted-foreground">
                {trl("{n} rows", { n: g.rows })} ·{" "}
                <MoneyText minor={g.totalMinor} currency={currency} tone="plain" showIcon={false} />
              </span>
              <div className="space-y-1">
                <CategorySelect
                  aria-label={trl("Category for {payee}", { payee: g.payee })}
                  value={choices[g.payee] ?? g.categoryId ?? ""}
                  onValueChange={(id) => id && onChoose(g.payee, id)}
                  placeholder={trl("Needs a category")}
                />
                <span className="block text-xs text-muted-foreground">
                  {choices[g.payee] ? trl("you chose") : g.categoryId ? byLabel(g.by) : ""}
                </span>
              </div>
            </li>
          ))}
        </ul>
        {payees > groups.length ? (
          <p className="text-xs text-muted-foreground">
            {trl("Showing {shown} of {total} payees. The rest are categorised automatically.", {
              shown: groups.length,
              total: payees,
            })}
          </p>
        ) : null}
      </div>
    </details>
  );
}
