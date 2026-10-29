import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, Check, Clock, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { MoneyText } from "@/components/money";
import { type FeedItem, ICONS, SEVERITY, SEVERITY_WORD } from "@/components/Notifications";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/queries";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
const FILTERS: { value: string; label: string; kinds: FeedItem["kind"][] | null }[] = [
  { value: "all", label: "Everything", kinds: null },
  { value: "money", label: "Bills and money owed", kinds: ["bill", "trial", "pending", "reminder"] },
  { value: "cover", label: "Insurance and holdings", kinds: ["policy", "holding"] },
  { value: "papers", label: "Documents and IDs", kinds: ["document", "person"] },
  { value: "plans", label: "Goals and proposals", kinds: ["goal", "proposal"] },
];

/** Everything that needs the family's attention, in one place. The bell shows the same list in short. */
export function AlertsPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState("all");
  const feed = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ items: FeedItem[]; unread: number }>("/api/notifications"),
  });
  const setState = useMutation({
    mutationFn: (v: { key: string; state: "read" | "dismissed" | "snoozed"; days?: number }) =>
      api("/api/notifications/state", { method: "POST", body: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const kinds = FILTERS.find((f) => f.value === filter)?.kinds ?? null;
  const items = (feed.data?.items ?? []).filter((i) => !kinds || kinds.includes(i.kind));
  const groups: { title: string; severity: FeedItem["severity"] }[] = [
    { title: "Needs attention", severity: "urgent" },
    { title: "Coming up", severity: "soon" },
    { title: "For your information", severity: "info" },
  ];

  return (
    <>
      <PageHeader
        title={trl("Alerts")}
        description={trl("Bills, premiums, papers that expire and money owed, with the most urgent first.")}
      />
      <div role="group" aria-label={trl("Filter alerts")} className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            size="sm"
            variant={filter === f.value ? "primary" : "secondary"}
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>
      {feed.isPending ? (
        <Skeleton className="h-48" />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BellOff />}
            title={trl("Nothing needs you right now")}
            description={trl("When a bill, premium, document or reminder comes due, it shows up here and in the bell.")}
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => {
            const rows = items.filter((i) => i.severity === g.severity);
            if (rows.length === 0) return null;
            return (
              <section key={g.severity} aria-label={g.title}>
                <h2 className="mb-2 text-sm font-medium text-muted-foreground">
                  {g.title} ({rows.length})
                </h2>
                <Card>
                  <CardBody className="p-0">
                    <ul className="divide-y divide-border">
                      {rows.map((item) => {
                        const Icon = ICONS[item.kind];
                        return (
                          <li key={item.key} className={cn("flex items-center gap-3 p-3")}>
                            <span
                              className={cn(
                                "flex size-9 shrink-0 items-center justify-center rounded-full",
                                SEVERITY[item.severity],
                              )}
                            >
                              <Icon className="size-4" aria-hidden="true" />
                              <span className="sr-only">{SEVERITY_WORD[item.severity]}</span>
                            </span>
                            <Link
                              to={item.link.startsWith("#") ? "/" : item.link}
                              onClick={() => !item.read && setState.mutate({ key: item.key, state: "read" })}
                              className="min-w-0 flex-1"
                            >
                              <span className="flex items-baseline justify-between gap-2">
                                <span className={cn("truncate text-sm", !item.read && "font-semibold")}>
                                  {item.title}
                                </span>
                                {item.amountMinor && item.currency ? (
                                  <MoneyText minor={item.amountMinor} currency={item.currency} tone="plain" />
                                ) : null}
                              </span>
                              <span className="block text-sm text-muted-foreground">{item.body}</span>
                            </Link>
                            <span className="flex shrink-0 gap-0.5">
                              {!item.read ? (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Mark ${item.title} as read`}
                                  onClick={() => setState.mutate({ key: item.key, state: "read" })}
                                >
                                  <Check />
                                </Button>
                              ) : null}
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Snooze ${item.title} for a day`}
                                onClick={() => setState.mutate({ key: item.key, state: "snoozed", days: 1 })}
                              >
                                <Clock />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Dismiss ${item.title}`}
                                onClick={() => setState.mutate({ key: item.key, state: "dismissed" })}
                              >
                                <X />
                              </Button>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </CardBody>
                </Card>
              </section>
            );
          })}
        </div>
      )}
      <p className="mt-6 text-xs text-muted-foreground">
        {trl("Tax and GST dates here are general reminders from a table your accountant has yet to confirm for you. They are not advice, and notified extensions can move them. You can turn them off, or say which apply to you, under Settings, Tax dates.")}
      </p>
    </>
  );
}
