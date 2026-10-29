import { useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Sankey, Tooltip } from "recharts";
import { fmt, fmtCompact } from "@/lib/money";
import { Button } from "./ui/button";

import { trl } from "@/lib/i18n";
export interface SpendSlice {
  name: string;
  valueMinor: string;
  color: string;
}

/** Largest `keep - 1` slices, with the long tail folded into one so a chart never has twenty colours. */
function mergeByName(input: SpendSlice[]): SpendSlice[] {
  const merged = new Map<string, SpendSlice>();
  for (const r of input) {
    const have = merged.get(r.name);
    merged.set(
      r.name,
      have ? { ...have, valueMinor: (BigInt(have.valueMinor) + BigInt(r.valueMinor)).toString() } : r,
    );
  }
  return [...merged.values()];
}

function toSlices(input: SpendSlice[], keep = 7): SpendSlice[] {
  // two slices with one name (the tail already folded by the server, and ours) are one slice
  const rows = mergeByName(input);
  const sorted = [...rows].sort((a, b) => Number(BigInt(b.valueMinor) - BigInt(a.valueMinor)));
  if (sorted.length <= keep) return sorted;
  const head = sorted.slice(0, keep - 1);
  const rest = sorted.slice(keep - 1).reduce((s, r) => s + BigInt(r.valueMinor), 0n);
  return mergeByName([
    ...head,
    { name: "Everything else", valueMinor: rest.toString(), color: "var(--chart-8)" },
  ]).sort((a, b) => Number(BigInt(b.valueMinor) - BigInt(a.valueMinor)));
}

/** Where the money went, as a ring and a weighted list. The list is the accessible version of the ring. */
export function SpendingDonut({ rows, currency }: { rows: SpendSlice[]; currency: string }) {
  const slices = toSlices(rows);
  const total = slices.reduce((s, r) => s + BigInt(r.valueMinor), 0n);
  if (total <= 0n) return null;
  const summary = `Spending by category, ${fmt(total, currency)} in total. ${slices
    .slice(0, 3)
    .map((s) => `${s.name} ${fmt(s.valueMinor, currency)}`)
    .join(", ")}.`;
  const data = slices.map((s) => ({
    name: s.name,
    value: Number(BigInt(s.valueMinor)) / 100,
    color: s.color,
  }));
  return (
    <div className="grid items-center gap-4 sm:grid-cols-2">
      <div role="img" aria-label={summary} className="relative mx-auto h-44 w-44">
        <div aria-hidden="true" className="size-full">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart accessibilityLayer={false}>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius="62%"
                outerRadius="100%"
                paddingAngle={1.5}
                stroke="var(--card)"
                strokeWidth={2}
                isAnimationActive={false}
                rootTabIndex={-1}
              >
                {data.map((d) => (
                  <Cell key={d.name} fill={d.color} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xs text-muted-foreground">{trl("Spent")}</span>
          <span className="tnum text-sm font-semibold">{fmtCompact(total, currency)}</span>
        </div>
      </div>
      <ul className="space-y-2 text-sm">
        {slices.map((s) => (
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
              {fmt(s.valueMinor, currency)}
              <span className="ml-2 inline-block w-10 text-right">
                {(Number((BigInt(s.valueMinor) * 1000n) / total) / 10).toFixed(0)}%
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface SankeyNodeProps {
  x: number;
  y: number;
  width: number;
  height: number;
  index: number;
  payload: { name: string; color?: string; valueMinor?: string; sharePct?: string };
}

function SankeyLink(props: Record<string, unknown>) {
  const p = props as {
    sourceX: number;
    sourceY: number;
    targetX: number;
    targetY: number;
    sourceControlX: number;
    targetControlX: number;
    linkWidth: number;
    payload?: { color?: string };
  };
  const d = `M${p.sourceX},${p.sourceY}C${p.sourceControlX},${p.sourceY} ${p.targetControlX},${p.targetY} ${p.targetX},${p.targetY}`;
  return (
    <path
      d={d}
      fill="none"
      stroke={p.payload?.color ?? "var(--chart-1)"}
      strokeOpacity={0.56}
      strokeWidth={Math.max(1, p.linkWidth)}
    />
  );
}

/** One month as a flow: what came in on the left, where it went on the right (and what was kept). */
export function CashflowSankey({
  receivedMinor,
  rows,
  currency,
}: {
  receivedMinor: string;
  rows: SpendSlice[];
  currency: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const slices = toSlices(rows, 8).filter((s) => BigInt(s.valueMinor) > 0n);
  if (slices.length === 0) return null;
  const received = BigInt(receivedMinor);
  const spent = slices.reduce((s, r) => s + BigInt(r.valueMinor), 0n);
  const kept = received - spent;
  // a flow needs a source at least as big as what leaves it; when spending beats income the source is the spend
  const source = received > spent ? received : spent;
  const palette = [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
    "var(--chart-6)",
    "var(--chart-7)",
    "var(--chart-8)",
  ];
  const targets = slices.map((s, i) => ({
    ...s,
    color: palette[i % palette.length],
    sharePct: (Number((BigInt(s.valueMinor) * 1000n) / source) / 10).toFixed(1),
  }));
  if (kept > 0n)
    targets.push({
      name: "Kept",
      valueMinor: kept.toString(),
      color: "var(--success)",
      sharePct: (Number((kept * 1000n) / source) / 10).toFixed(1),
    });
  const nodes = [{ name: received >= spent ? "Received" : "Money out", color: "var(--chart-2)" }, ...targets];
  const links = targets.map((t, i) => ({
    source: 0,
    target: i + 1,
    value: Number(BigInt(t.valueMinor)) / 100,
    color: t.color,
  }));
  const summary = `Cash flow this month: ${fmt(source, currency)} ${received >= spent ? "received" : "spent"}; ${slices
    .slice(0, 3)
    .map((s) => `${s.name} ${fmt(s.valueMinor, currency)}`)
    .join(", ")}${kept > 0n ? `; kept ${fmt(kept, currency)}` : ""}.`;

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? "Show chart" : "Show as table"}
        </Button>
      </div>
      {asTable ? (
        <table className="w-full text-sm">
          <caption className="sr-only">{summary}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="py-2 font-medium">
                {trl("Where it went")}
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                {trl("Amount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {targets.map((t) => (
              <tr key={t.name} className="border-b border-border/60">
                <th scope="row" className="py-2 text-left font-normal">
                  {t.name}
                </th>
                <td className="tnum py-2 text-right">{fmt(t.valueMinor, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div role="img" aria-label={summary} className="h-72 w-full">
          <div aria-hidden="true" className="size-full">
            <ResponsiveContainer width="100%" height="100%">
              <Sankey
                data={{ nodes, links }}
                nodePadding={14}
                nodeWidth={10}
                margin={{ top: 16, right: 240, bottom: 8, left: 8 }}
                link={SankeyLink}
                node={(p: SankeyNodeProps) => (
                  <g>
                    <rect
                      x={p.x}
                      y={p.y}
                      width={p.width}
                      height={Math.max(p.height, 2)}
                      rx={2}
                      fill={p.payload.color ?? "var(--chart-1)"}
                    />
                    <text
                      x={p.index === 0 ? p.x : p.x + p.width + 8}
                      y={p.index === 0 ? p.y - 6 : p.y + p.height / 2}
                      dominantBaseline={p.index === 0 ? "auto" : "middle"}
                      fontSize={12}
                      fill="var(--foreground)"
                    >
                      {p.payload.name}
                    </text>
                    {p.index > 0 ? (
                      <text
                        x={p.x + p.width + 140}
                        y={p.y + p.height / 2}
                        dominantBaseline="middle"
                        textAnchor="end"
                        fontSize={12}
                        fill="var(--muted-foreground)"
                      >
                        {fmt(p.payload.valueMinor ?? "0", currency)} · {p.payload.sharePct ?? "0.0"}%
                      </text>
                    ) : null}
                  </g>
                )}
                iterations={32}
              >
                <Tooltip
                  contentStyle={{
                    background: "var(--card)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    color: "var(--foreground)",
                  }}
                  formatter={(v: number) => fmt(BigInt(Math.round(v * 100)), currency)}
                />
              </Sankey>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
