import { useQuery } from "@tanstack/react-query";
import { MoneyText } from "@/components/money";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { api } from "@/lib/api";
import { trl } from "@/lib/i18n";
import { dateLabel, fmt, fmtCompact, monthLabel } from "@/lib/money";

interface History {
  currency: string;
  since: string;
  points: { month: string; date: string; netMinor: string; notCounted: number }[];
}

/**
 * What you were worth at the end of each month, from the days the app recorded it. A month nobody recorded is not in the
 * line and is never worked out afterwards, so the line is only ever what was true on the day.
 */
export function NetWorthHistory() {
  const q = useQuery({
    queryKey: ["net-worth-history"],
    queryFn: () => api<History>("/api/reports/net-worth-history"),
    staleTime: 5 * 60_000,
  });
  return (
    <Card>
      <CardHeader
        title={trl("Net worth over time")}
        description={trl("The last day recorded in each month.")}
      />
      <CardBody>
        {q.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : q.isError ? (
          <p className="text-sm text-muted-foreground">{trl("The history could not be loaded now.")}</p>
        ) : q.data.points.length < 2 ? (
          <p className="text-sm text-muted-foreground">
            {trl(
              "The history starts on {date}. Each day the app is used adds a point, so the line fills in from here.",
              {
                date: dateLabel(q.data.since),
              },
            )}
          </p>
        ) : (
          <Line data={q.data} />
        )}
      </CardBody>
    </Card>
  );
}

function Line({ data }: { data: History }) {
  const values = data.points.map((p) => Number(BigInt(p.netMinor)));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const w = 320;
  const h = 96;
  const pad = 6;
  const xy = values.map(
    (v, i) =>
      [pad + (i * (w - 2 * pad)) / (values.length - 1), h - pad - ((v - lo) / span) * (h - 2 * pad)] as const,
  );
  const first = data.points[0];
  const last = data.points[data.points.length - 1];
  if (!first || !last) return null;
  const change = BigInt(last.netMinor) - BigInt(first.netMinor);
  return (
    <div className="space-y-3">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-24 w-full text-foreground"
        role="img"
        aria-label={trl("Net worth went from {from} in {fromMonth} to {to} in {toMonth}.", {
          from: fmt(first.netMinor, data.currency),
          fromMonth: monthLabel(first.month),
          to: fmt(last.netMinor, data.currency),
          toMonth: monthLabel(last.month),
        })}
      >
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={xy.map(([x, y]) => `${x},${y}`).join(" ")}
        />
        {xy.map(([x, y], i) => (
          <circle key={data.points[i]?.month} cx={x} cy={y} r="2.5" fill="currentColor" />
        ))}
      </svg>
      <p className="text-sm text-muted-foreground">
        {change >= 0n ? trl("Up") : trl("Down")}{" "}
        <MoneyText
          minor={(change < 0n ? -change : change).toString()}
          currency={data.currency}
          tone="plain"
          showIcon={false}
        />{" "}
        {trl("since {month}.", { month: monthLabel(first.month) })}
      </p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-3">
        {data.points.slice(-6).map((p) => (
          <li key={p.month} className="flex justify-between gap-2">
            <span>{monthLabel(p.month)}</span>
            <span className="tnum text-foreground">{fmtCompact(p.netMinor, data.currency)}</span>
          </li>
        ))}
      </ul>
      {data.points.some((p) => p.notCounted > 0) ? (
        <p className="text-xs text-muted-foreground">
          {trl(
            "Some months left out accounts that had no exchange rate yet, so those months may be a little low.",
          )}
        </p>
      ) : null}
    </div>
  );
}
