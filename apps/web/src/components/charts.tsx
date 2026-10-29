import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmt, fmtCompact, monthLabel } from "@/lib/money";
import { Button } from "./ui/button";

import { trl } from "@/lib/i18n";
export interface CashflowDatum {
  month: string;
  incomeMinor: string;
  expenseMinor: string;
  netMinor: string;
}

/**
 * Income vs spending by month. Charts are not readable by screen readers, so every chart ships with
 * (a) a one-sentence summary as its accessible name and (b) a real data table behind a toggle.
 */
export function CashflowChart({ data, currency }: { data: CashflowDatum[]; currency: string }) {
  const [asTable, setAsTable] = useState(false);
  const rows = data.map((d) => ({
    month: monthLabel(d.month),
    Income: Number(BigInt(d.incomeMinor)) / 100,
    Spending: Number(BigInt(d.expenseMinor)) / 100,
  }));
  const last = data[data.length - 1];
  const summary = last
    ? `Cash flow for the last ${data.length} months. ${monthLabel(last.month, "long")}: income ${fmt(last.incomeMinor, currency)}, spending ${fmt(last.expenseMinor, currency)}.`
    : "No cash flow yet.";

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? "Show chart" : "Show as table"}
        </Button>
      </div>
      {asTable ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{summary}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-4 font-medium">
                  {trl("Month")}
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  {trl("Income")}
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  {trl("Spending")}
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  {trl("Net")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.month} className="border-b border-border/60">
                  <th scope="row" className="py-2 pr-4 text-left font-normal">
                    {monthLabel(d.month, "long")}
                  </th>
                  <td className="tnum py-2 pr-4 text-right">{fmt(d.incomeMinor, currency)}</td>
                  <td className="tnum py-2 pr-4 text-right">{fmt(d.expenseMinor, currency)}</td>
                  <td className="tnum py-2 text-right font-medium">{fmt(d.netMinor, currency, "always")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div role="img" aria-label={summary} className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={4}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="month"
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
              />
              <YAxis
                width={56}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                tickFormatter={(v: number) => fmtCompact(BigInt(Math.round(v * 100)), currency)}
              />
              <Tooltip
                cursor={{ fill: "var(--accent)" }}
                contentStyle={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  color: "var(--foreground)",
                  boxShadow: "var(--shadow-lg)",
                }}
                formatter={(v: number) => fmt(BigInt(Math.round(v * 100)), currency)}
              />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12, color: "var(--muted-foreground)" }} />
              <Bar dataKey="Income" fill="var(--money-in)" radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Bar dataKey="Spending" fill="var(--chart-spend)" radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
