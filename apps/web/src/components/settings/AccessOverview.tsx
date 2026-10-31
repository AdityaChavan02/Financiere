import { useQuery } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import { Link } from "react-router";
import { Badge, Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { api } from "@/lib/api";
import { trl } from "@/lib/i18n";
import { dateLabel } from "@/lib/money";

interface Overview {
  accounts: {
    id: string;
    name: string;
    visibility: string;
    sharedWith: { userId: string; name: string; permission: string }[];
    headsWhoSee: string[];
  }[];
  heads: string[];
  sharedWithMe: { id: string; name: string; ownerName: string; permission: string }[];
  changes: {
    at: string;
    accountId: string;
    accountName: string | null;
    by: string | null;
    detail: { visibility?: string; shares?: number };
  }[];
}

/** Who can see what of yours: each account you own, whether the head of the household can see it, and what changed lately. */
export function AccessOverview() {
  const q = useQuery({
    queryKey: ["access-overview"],
    queryFn: () => api<Overview>("/api/accounts/access-overview"),
    staleTime: 60_000,
  });
  return (
    <Card>
      <CardHeader
        title={trl("Who can see my accounts")}
        description={trl(
          "You decide this for each account you own. The head of the household sees a private account only if you share it with them.",
        )}
      />
      <CardBody className="space-y-5">
        {q.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : q.isError ? (
          <p className="text-sm text-muted-foreground">{trl("This could not be loaded now.")}</p>
        ) : (
          <>
            {q.data.accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{trl("You do not own any account yet.")}</p>
            ) : (
              <ul className="divide-y divide-border">
                {q.data.accounts.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{a.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {a.visibility === "household"
                          ? trl("Everyone in the household can see it.")
                          : a.sharedWith.length === 0
                            ? trl("Only you can see it.")
                            : trl("You and {names} can see it.", {
                                names: a.sharedWith.map((s) => s.name).join(", "),
                              })}
                      </p>
                    </div>
                    {q.data.heads.length > 0 ? (
                      a.headsWhoSee.length > 0 ? (
                        <Badge>
                          <Eye className="size-3" aria-hidden="true" /> {trl("The head can see it")}
                        </Badge>
                      ) : (
                        <Badge tone="success">
                          <EyeOff className="size-3" aria-hidden="true" /> {trl("Hidden from the head")}
                        </Badge>
                      )
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              {trl("To change who sees an account, open it in")}{" "}
              <Link className="underline" to="/accounts">
                {trl("Accounts")}
              </Link>
              .
            </p>

            {q.data.sharedWithMe.length > 0 ? (
              <section aria-labelledby="swm-h">
                <h3 id="swm-h" className="mb-1 text-sm font-semibold">
                  {trl("Shared with you")}
                </h3>
                <ul className="text-sm text-muted-foreground">
                  {q.data.sharedWithMe.map((s) => (
                    <li key={s.id}>
                      {trl("{account} from {owner}, you can {permission}.", {
                        account: s.name,
                        owner: s.ownerName,
                        permission: s.permission === "edit" ? trl("see and change it") : trl("see it"),
                      })}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section aria-labelledby="chg-h">
              <h3 id="chg-h" className="mb-1 text-sm font-semibold">
                {trl("Recent changes")}
              </h3>
              {q.data.changes.length === 0 ? (
                <p className="text-sm text-muted-foreground">{trl("Nothing has changed yet.")}</p>
              ) : (
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {q.data.changes.slice(0, 10).map((c) => (
                    <li key={`${c.accountId}-${c.at}`}>
                      {dateLabel(c.at.slice(0, 10))}: {c.accountName ?? trl("an account")}{" "}
                      {c.detail.visibility === "household"
                        ? trl("was made visible to the household")
                        : trl("was made private, shared with {n} people", { n: c.detail.shares ?? 0 })}
                      {c.by ? ` ${trl("by {name}", { name: c.by })}` : ""}.
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </CardBody>
    </Card>
  );
}
