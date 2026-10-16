import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";

/**
 * A change shown three ways at once (arrow, sign and colour), so it never relies on colour alone.
 * `goodWhen` says which direction is welcome: spending going down is good news, saving going down is not.
 */
export function Trend({
  pct,
  goodWhen = "up",
  suffix = "",
  className,
}: {
  pct: number | null | undefined;
  goodWhen?: "up" | "down";
  suffix?: string;
  className?: string;
}) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
  const flat = Math.abs(pct) < 0.05;
  const up = pct > 0;
  const good = flat ? null : up === (goodWhen === "up");
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "tnum inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium",
        good === null ? "text-muted-foreground" : good ? "text-success-ink" : "text-danger-ink",
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      <span className="sr-only">{flat ? "Unchanged" : up ? "Up" : "Down"} </span>
      {flat ? "0%" : `${up ? "+" : "-"}${Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}%`}
      {suffix}
    </span>
  );
}

export interface DonutSlice {
  name: string;
  value: number;
  color: string;
}

/** A multicoloured ring with a centre label. The legend beside it is the accessible version of the ring. */
export function Donut({
  slices,
  centreLabel,
  centreValue,
  summary,
  className,
}: {
  slices: DonutSlice[];
  centreLabel: string;
  centreValue: string;
  summary: string;
  className?: string;
}) {
  const live = slices.filter((s) => s.value > 0);
  return (
    <div
      role="img"
      aria-label={summary}
      className={cn("relative mx-auto aspect-square w-full max-w-44", className)}
    >
      <div aria-hidden="true" className="size-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer={false}>
            <Pie
              data={live.length > 0 ? live : [{ name: "none", value: 1, color: "var(--muted)" }]}
              dataKey="value"
              nameKey="name"
              innerRadius="62%"
              outerRadius="100%"
              paddingAngle={live.length > 1 ? 1.5 : 0}
              stroke="var(--card)"
              strokeWidth={2}
              isAnimationActive={false}
              rootTabIndex={-1}
            >
              {(live.length > 0 ? live : [{ name: "none", color: "var(--muted)" }]).map((s) => (
                <Cell key={s.name} fill={s.color} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xs text-muted-foreground">{centreLabel}</span>
        <span className="tnum text-sm font-semibold">{centreValue}</span>
      </div>
    </div>
  );
}

/** Name, colour dot and share for each slice. */
export function DonutLegend({ slices, className }: { slices: DonutSlice[]; className?: string }) {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  return (
    <ul className={cn("space-y-1.5 text-sm", className)}>
      {slices
        .filter((s) => s.value > 0)
        .map((s) => (
          <li key={s.name} className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="size-2.5 shrink-0 rounded-full"
                style={{ background: s.color }}
                aria-hidden="true"
              />
              <span className="truncate">{s.name}</span>
            </span>
            <span className="tnum shrink-0 text-muted-foreground">
              {Math.round((s.value / total) * 100)}%
            </span>
          </li>
        ))}
    </ul>
  );
}
