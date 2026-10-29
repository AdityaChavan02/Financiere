import * as Popover from "@radix-ui/react-popover";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlarmClock,
  Bell,
  CalendarClock,
  Check,
  Clock,
  Coins,
  FileText,
  GitCompareArrows,
  HandCoins,
  PiggyBank,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { MoneyText } from "./money";
import { Button } from "./ui/button";
import { Input } from "./ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger, Tooltip } from "./ui/menu";

import { trl } from "@/lib/i18n";
export interface FeedItem {
  key: string;
  kind:
    | "bill"
    | "trial"
    | "document"
    | "person"
    | "goal"
    | "proposal"
    | "reminder"
    | "policy"
    | "fund"
    | "review"
    | "pending"
    | "holding";
  severity: "urgent" | "soon" | "info";
  title: string;
  body: string;
  link: string;
  dueOn: string | null;
  amountMinor: string | null;
  currency: string | null;
  read: boolean;
}
interface Reminder {
  id: string;
  title: string;
  note: string;
  dueOn: string;
  repeat: "none" | "weekly" | "monthly" | "yearly";
  shared: boolean;
  doneAt: string | null;
  mine: boolean;
}

export const ICONS = {
  bill: CalendarClock,
  trial: Clock,
  document: FileText,
  person: UserRound,
  goal: Target,
  proposal: Sparkles,
  reminder: AlarmClock,
  policy: ShieldCheck,
  pending: HandCoins,
  holding: Coins,
  fund: PiggyBank,
  review: GitCompareArrows,
} as const;

export const SEVERITY: Record<FeedItem["severity"], string> = {
  urgent: "bg-danger-soft text-danger",
  soon: "bg-warning-soft text-warning",
  info: "bg-primary-soft text-primary-text",
};
export const SEVERITY_WORD: Record<FeedItem["severity"], string> = {
  urgent: "Needs attention",
  soon: "Coming up",
  info: "For your information",
};

const today = () => new Date().toLocaleDateString("en-CA");

/** The bell: what needs you (derived from your data) and the reminders you set yourself. */
export function Notifications() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("alerts");

  const feed = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ items: FeedItem[]; unread: number }>("/api/notifications"),
    refetchInterval: 60_000,
    staleTime: 20_000,
  });
  const reminders = useQuery({
    queryKey: ["reminders"],
    queryFn: () => api<{ reminders: Reminder[] }>("/api/reminders"),
    enabled: open,
  });

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["notifications"] }),
      qc.invalidateQueries({ queryKey: ["reminders"] }),
    ]);
  const setState = useMutation({
    mutationFn: (v: { key: string; state: "read" | "unread" | "dismissed" | "snoozed"; days?: number }) =>
      api("/api/notifications/state", { method: "POST", body: v }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const readAll = useMutation({
    mutationFn: () => api("/api/notifications/read-all", { method: "POST" }),
    onSuccess: refresh,
  });

  const unread = feed.data?.unread ?? 0;
  const items = feed.data?.items ?? [];

  function go(item: FeedItem) {
    if (!item.read) setState.mutate({ key: item.key, state: "read" });
    if (item.link === "#reminders") return setTab("reminders");
    setOpen(false);
    navigate(item.link);
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip content={trl("Notifications and reminders")}>
        <Popover.Trigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative"
            aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
            data-testid="notifications-button"
          >
            <Bell />
            {unread > 0 ? (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 flex min-w-5 items-center justify-center rounded-full bg-danger px-1 text-caption font-semibold leading-5 text-white dark:text-[#0b0d12]"
              >
                {unread > 9 ? "9+" : unread}
              </span>
            ) : null}
          </Button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          aria-label={trl("Notifications and reminders")}
          className="z-50 w-[min(26rem,calc(100vw-1.5rem))] rounded-lg border border-border bg-card text-card-foreground shadow-pop animate-pop-in"
        >
          <Tabs value={tab} onValueChange={setTab}>
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 pt-2">
              <TabsList className="border-0">
                <TabsTrigger value="alerts">
                  Alerts
                  {unread > 0 ? <span className="ml-1.5 text-xs text-muted-foreground">{unread}</span> : null}
                </TabsTrigger>
                <TabsTrigger value="reminders">{trl("Reminders")}</TabsTrigger>
              </TabsList>
              {tab === "alerts" && unread > 0 ? (
                <button
                  type="button"
                  className="cursor-pointer rounded px-2 py-1 text-xs font-medium text-primary-text hover:bg-accent"
                  onClick={() => readAll.mutate()}
                >
                  {trl("Mark all read")}
                </button>
              ) : null}
            </div>

            <TabsContent value="alerts" className="max-h-[min(28rem,70vh)] overflow-y-auto outline-none">
              {feed.isLoading ? (
                <p className="p-6 text-center text-sm text-muted-foreground">{trl("Loading…")}</p>
              ) : items.length === 0 ? (
                <div className="p-8 text-center">
                  <Check className="mx-auto size-6 text-success" aria-hidden="true" />
                  <p className="mt-2 text-sm font-medium">{trl("You are all caught up")}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {trl("Bills, trials, expiring documents and goals show up here when they need you.")}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-border" aria-label={trl("Alerts")}>
                  {items.map((item) => {
                    const Icon = ICONS[item.kind];
                    return (
                      <li key={item.key} className={cn("flex gap-3 p-3")}>
                        <span
                          className={cn(
                            "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full",
                            SEVERITY[item.severity],
                          )}
                        >
                          <Icon className="size-4" aria-hidden="true" />
                          <span className="sr-only">{SEVERITY_WORD[item.severity]}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => go(item)}
                          className="min-w-0 flex-1 cursor-pointer text-left"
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
                        </button>
                        <span className="flex shrink-0 flex-col gap-0.5">
                          <Tooltip content={trl("Remind me tomorrow")}>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 sm:size-7"
                              aria-label={`Snooze ${item.title} for a day`}
                              onClick={() => setState.mutate({ key: item.key, state: "snoozed", days: 1 })}
                            >
                              <Clock />
                            </Button>
                          </Tooltip>
                          <Tooltip content={trl("Dismiss")}>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 sm:size-7"
                              aria-label={`Dismiss ${item.title}`}
                              onClick={() => setState.mutate({ key: item.key, state: "dismissed" })}
                            >
                              <X />
                            </Button>
                          </Tooltip>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </TabsContent>

            <TabsContent value="reminders" className="max-h-[min(28rem,70vh)] overflow-y-auto outline-none">
              <ReminderForm onAdded={refresh} />
              <ul className="divide-y divide-border border-t border-border" aria-label={trl("Reminders")}>
                {(reminders.data?.reminders ?? []).length === 0 && !reminders.isLoading ? (
                  <li className="p-6 text-center text-sm text-muted-foreground">
                    {trl("Nothing to remember yet. Add a date above and it will appear in your alerts that day.")}
                  </li>
                ) : null}
                {(reminders.data?.reminders ?? []).map((r) => (
                  <ReminderRow key={r.id} r={r} onChanged={refresh} />
                ))}
              </ul>
            </TabsContent>
          </Tabs>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function ReminderForm({ onAdded }: { onAdded: () => void }) {
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState(today());
  const [repeat, setRepeat] = useState<Reminder["repeat"]>("none");
  const [shared, setShared] = useState(false);
  const add = useMutation({
    mutationFn: () => api("/api/reminders", { method: "POST", body: { title, dueOn, repeat, shared } }),
    onSuccess: () => {
      setTitle("");
      setRepeat("none");
      onAdded();
      toast.success("Reminder added");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <form
      className="space-y-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) add.mutate();
      }}
    >
      <label className="sr-only" htmlFor="reminder-title">
        {trl("What should we remind you about?")}
      </label>
      <Input
        id="reminder-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={trl("Remind me to…")}
        maxLength={140}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="reminder-date">
          {trl("Date")}
        </label>
        <Input
          id="reminder-date"
          type="date"
          value={dueOn}
          onChange={(e) => setDueOn(e.target.value)}
          className="w-auto flex-1"
        />
        <label className="sr-only" htmlFor="reminder-repeat">
          {trl("Repeat")}
        </label>
        <select
          id="reminder-repeat"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value as Reminder["repeat"])}
          className="min-h-11 rounded-md border border-input bg-card px-2 text-base sm:min-h-9 sm:text-sm"
        >
          <option value="none">{trl("Once")}</option>
          <option value="weekly">{trl("Every week")}</option>
          <option value="monthly">{trl("Every month")}</option>
          <option value="yearly">{trl("Every year")}</option>
        </select>
      </div>
      <div className="flex items-center justify-between gap-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          Share with the household
        </label>
        <Button type="submit" variant="primary" size="sm" loading={add.isPending} disabled={!title.trim()}>
          {trl("Add")}
        </Button>
      </div>
    </form>
  );
}

function ReminderRow({ r, onChanged }: { r: Reminder; onChanged: () => void }) {
  const done = useMutation({
    mutationFn: () => api(`/api/reminders/${r.id}/done`, { method: "POST" }),
    onSuccess: onChanged,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: () => api(`/api/reminders/${r.id}`, { method: "DELETE" }),
    onSuccess: onChanged,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const overdue = !r.doneAt && r.dueOn < today();
  return (
    <li className={cn("flex items-center gap-2 p-3", r.doneAt && "opacity-60")}>
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm font-medium", r.doneAt && "line-through")}>{r.title}</p>
        <p className={cn("text-xs", overdue ? "font-medium text-danger" : "text-muted-foreground")}>
          {r.doneAt ? "Done" : overdue ? "Overdue, was " : ""}
          {r.doneAt ? "" : r.dueOn}
          {r.repeat !== "none" ? ` · ${r.repeat}` : ""}
          {r.shared ? " · household" : ""}
        </p>
      </div>
      {!r.doneAt ? (
        <Tooltip content={trl("Mark done")}>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 sm:size-7"
            aria-label={`Mark ${r.title} done`}
            onClick={() => done.mutate()}
          >
            <Check />
          </Button>
        </Tooltip>
      ) : null}
      {r.mine ? (
        <Tooltip content={trl("Delete")}>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 sm:size-7"
            aria-label={`Delete ${r.title}`}
            onClick={() => del.mutate()}
          >
            <Trash2 />
          </Button>
        </Tooltip>
      ) : null}
    </li>
  );
}
