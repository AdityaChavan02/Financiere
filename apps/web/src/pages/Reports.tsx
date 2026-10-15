import { Download, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CashflowChart } from "@/components/charts";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Skeleton } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { download } from "@/lib/api";
import { fmt, monthLabel } from "@/lib/money";
import { errorMessage, useDashboard } from "@/lib/queries";

export function ReportsPage() {
  const [months, setMonths] = useState("12");
  const data = useDashboard(Number(months));
  const d = data.data;

  const totals = d
    ? d.cashflow.reduce(
        (a, m) => ({ inc: a.inc + BigInt(m.incomeMinor), exp: a.exp + BigInt(m.expenseMinor) }),
        { inc: 0n, exp: 0n },
      )
    : null;

  return (
    <>
      <PageHeader
        title="Reports"
        description="Trends over time, and everything you can take out."
        actions={
          <>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print or save as PDF
            </Button>
            <div className="w-44">
              <Select
                aria-label="Period"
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
          <section aria-label="Totals" className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">Income</p>
              <p className="tnum mt-1 text-2xl font-semibold text-success">{fmt(totals.inc, d.currency)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">Spending</p>
              <p className="tnum mt-1 text-2xl font-semibold">{fmt(totals.exp, d.currency)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted-foreground">Net</p>
              <p
                className={`tnum mt-1 text-2xl font-semibold ${totals.inc - totals.exp < 0n ? "text-danger" : "text-success"}`}
              >
                {fmt(totals.inc - totals.exp, d.currency, "always")}
              </p>
            </Card>
          </section>
          <Card>
            <CardHeader
              title="Money in and out"
              description={`${monthLabel(d.cashflow[0]?.month ?? "")} to ${monthLabel(d.cashflow[d.cashflow.length - 1]?.month ?? "")}`}
            />
            <CardBody>
              <CashflowChart data={d.cashflow} currency={d.currency} />
            </CardBody>
          </Card>
        </>
      )}

      <Card className="mt-6">
        <CardHeader
          title="Export your data"
          description="Your data is yours. Take it any time, in a standard format."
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
