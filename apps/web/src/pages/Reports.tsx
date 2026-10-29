import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CashflowChart } from "@/components/charts";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { api, download } from "@/lib/api";
import { fmt, monthLabel } from "@/lib/money";
import { errorMessage, useDashboard } from "@/lib/queries";

import { trl } from "@/lib/i18n";
export function ReportsPage() {
  const [months, setMonths] = useState("12");
  const data = useDashboard(Number(months));
  const d = data.data;

  // what was kept counts money put into investments as kept, the same figure the home screen shows
  const totals = d
    ? d.cashflow.reduce(
        (a, m) => ({
          inc: a.inc + BigInt(m.incomeMinor),
          exp: a.exp + BigInt(m.expenseMinor),
          kept: a.kept + BigInt(m.keptMinor ?? m.netMinor),
        }),
        { inc: 0n, exp: 0n, kept: 0n },
      )
    : null;
  const fy = useQuery({
    queryKey: ["fiscal-year"],
    queryFn: () =>
      api<{
        currency: string;
        label: string;
        elapsedMonths?: number;
        months: {
          month: string;
          /** a month that has not begun */
          future?: boolean;
          incomeMinor: string;
          expenseMinor: string;
          investedMinor: string;
          loanPaymentsMinor: string;
          keptMinor: string;
        }[];
        totals: { incomeMinor: string; expenseMinor: string; investedMinor: string; keptMinor: string };
        previous: {
          startYear: number;
          totals: { incomeMinor: string; expenseMinor: string; keptMinor: string };
          /** the year before, over only the months this year has had */
          sameMonths?: { incomeMinor: string; expenseMinor: string; keptMinor: string };
        };
      }>("/api/reports/fiscal-year"),
  });

  return (
    <>
      <PageHeader
        title={trl("Reports")}
        description={trl("Trends over time, and everything you can take out.")}
        actions={
          <>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print or save as PDF
            </Button>
            <div className="w-44">
              <Select
                aria-label={trl("Period")}
                value={months}
                onValueChange={setMonths}
                options={[
                  { value: "3", label: "Last 3 months" },
                  { value: "6", label: "Last 6 months" },
                  { value: "12", label: "Last 12 months" },
                  { value: "24", label: "Last 24 months" },
                ]}
              />
            </div>
          </>
        }
      />

      {data.isPending || !d || !totals ? (
        <Skeleton className="h-80" />
      ) : (
        <>
          <section aria-label={trl("Totals")} className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Income")}</p>
              <p className="tnum mt-1 text-2xl font-semibold text-success">{fmt(totals.inc, d.currency)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Spending")}</p>
              <p className="tnum mt-1 text-2xl font-semibold">{fmt(totals.exp, d.currency)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">{trl("Kept")}</p>
              <p
                className={`tnum mt-1 text-2xl font-semibold ${totals.kept < 0n ? "text-danger" : "text-success"}`}
              >
                {fmt(totals.kept, d.currency, "always")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {trl("Income less spending, with investing counted as kept.")}
              </p>
            </Card>
          </section>
          <Card>
            <CardHeader
              title={trl("Money in and out")}
              description={`${monthLabel(d.cashflow[0]?.month ?? "")} to ${monthLabel(d.cashflow[d.cashflow.length - 1]?.month ?? "")}`}
            />
            <CardBody>
              <CashflowChart data={d.cashflow} currency={d.currency} />
            </CardBody>
          </Card>
        </>
      )}

      {fy.data ? (
        <Card className="mt-6" data-section="financial-year">
          <CardHeader
            title={`Financial year ${fy.data.label}`}
            description={trl("Month by month, from the start of your financial year (set in Settings).")}
          />
          <CardBody className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <caption className="sr-only">{trl("Income, spending, investing and what was kept, by month")}</caption>
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {trl("Month")}
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">
                    {trl("Income")}
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">
                    {trl("Spent")}
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">
                    {trl("Invested")}
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    {trl("Kept")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {fy.data.months.map((m) => (
                  <tr key={m.month} className="border-t border-border">
                    <th scope="row" className="py-2 pr-3 text-left font-normal">
                      {monthLabel(m.month)}
                    </th>
                    {m.future ? (
                      <td colSpan={4} className="py-2 text-right text-muted-foreground">
                        {trl("not yet")}
                      </td>
                    ) : (
                      <>
                        <td className="tnum py-2 pr-3 text-right">{fmt(m.incomeMinor, fy.data.currency)}</td>
                        <td className="tnum py-2 pr-3 text-right">{fmt(m.expenseMinor, fy.data.currency)}</td>
                        <td className="tnum py-2 pr-3 text-right">
                          {fmt(m.investedMinor, fy.data.currency)}
                        </td>
                        <td className="tnum py-2 text-right">
                          {fmt(m.keptMinor, fy.data.currency, "always")}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                <tr className="border-t-2 border-border font-medium">
                  <th scope="row" className="py-2 pr-3 text-left">
                    {trl("Year")}
                  </th>
                  <td className="tnum py-2 pr-3 text-right">
                    {fmt(fy.data.totals.incomeMinor, fy.data.currency)}
                  </td>
                  <td className="tnum py-2 pr-3 text-right">
                    {fmt(fy.data.totals.expenseMinor, fy.data.currency)}
                  </td>
                  <td className="tnum py-2 pr-3 text-right">
                    {fmt(fy.data.totals.investedMinor, fy.data.currency)}
                  </td>
                  <td className="tnum py-2 text-right">
                    {fmt(fy.data.totals.keptMinor, fy.data.currency, "always")}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted-foreground">
              {fy.data.elapsedMonths !== undefined &&
              fy.data.elapsedMonths < 12 &&
              fy.data.previous.sameMonths
                ? `In the same ${fy.data.elapsedMonths} month${fy.data.elapsedMonths === 1 ? "" : "s"} of the year before, you kept `
                : "The year before kept "}
              {fmt(
                (fy.data.elapsedMonths !== undefined && fy.data.elapsedMonths < 12
                  ? fy.data.previous.sameMonths
                  : undefined
                )?.keptMinor ?? fy.data.previous.totals.keptMinor,
                fy.data.currency,
                "always",
              )}{" "}
              from{" "}
              {fmt(
                (fy.data.elapsedMonths !== undefined && fy.data.elapsedMonths < 12
                  ? fy.data.previous.sameMonths
                  : undefined
                )?.incomeMinor ?? fy.data.previous.totals.incomeMinor,
                fy.data.currency,
              )}{" "}
              of income.
            </p>
          </CardBody>
        </Card>
      ) : null}

      <Card className="mt-6">
        <CardHeader
          title={trl("Export your data")}
          description={trl("Your data is yours. Take it any time, in a standard format.")}
        />
        <CardBody className="flex flex-wrap gap-2">
          {(
            [
              ["Transactions (CSV)", "/api/export/transactions.csv", "financer-transactions.csv"],
              ["Transactions (Excel)", "/api/export/transactions.xlsx", "financer-transactions.xlsx"],
              ["Full backup (JSON)", "/api/export/backup.json", "financer-backup.json"],
            ] as const
          ).map(([label, url, name]) => (
            <Button
              key={url}
              variant="secondary"
              onClick={() => void download(url, name).catch((e) => toast.error(errorMessage(e)))}
            >
              <Download aria-hidden="true" /> {label}
            </Button>
          ))}
        </CardBody>
      </Card>
    </>
  );
}
