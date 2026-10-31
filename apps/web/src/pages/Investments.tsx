import { DEFAULT_CURRENCY } from "@financer/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LineChart as LineChartIcon, Plus, Scissors, Tag } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { TaxEstimate, type TaxEstimateData } from "@/components/investments/TaxEstimate";
import { MoneyInput } from "@/components/money";
import { HoldingsPage } from "@/pages/Holdings";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { ProgressBar, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel, daysOld, fmt, monthLabel } from "@/lib/money";
import { errorMessage, invalidateMoney, useAccounts, useMe } from "@/lib/queries";

import { trl } from "@/lib/i18n";
interface Summary {
  currency: string;
  asOf: string;
  totals: {
    holdingsValueMinor: string;
    costMinor: string;
    unrealisedMinor: string;
    cashMinor: string;
    realisedAllTimeMinor: string;
    realisedThisYearMinor: string;
    shortTermMinor: string;
    longTermMinor: string;
    incomeThisYearMinor: string;
    annualReturnBp: number | null;
    financialYearStart: string;
  };
  taxEstimate: TaxEstimateData | null;
  accounts: {
    id: string;
    name: string;
    currency: string;
    cashMinor: string;
    holdingsValueMinor: string;
    totalMinor: string;
  }[];
  holdings: {
    accountId: string;
    accountName: string;
    currency: string;
    securityId: string;
    ticker: string;
    name: string;
    assetClass: string;
    subClass: string;
    qty: string;
    avgCost: string;
    price: string | null;
    priceSource: "recorded" | "trade" | "none";
    costMinor: string;
    valueMinor: string;
    gainMinor: string;
    gainBp: number | null;
  }[];
  allocation: { assetClass: string; valueMinor: string; weightBp: number }[];
}
interface Sec {
  id: string;
  ticker: string;
  name: string;
  currency: string;
  assetClass: string;
  subClass: string;
  exchange: string;
  archived: boolean;
  latestPrice: string | null;
  latestPriceDate: string | null;
  tradeCount: number;
}
interface Sale {
  tradeId: string;
  date: string;
  account: string;
  currency: string;
  ticker: string;
  qty: string;
  proceedsMinor: string;
  costMinor: string;
  gainMinor: string;
  /** the same sale worked out at the running average cost, for comparison with the first-in-first-out figure */
  gainAverageMinor?: string;
  term: "short" | "long" | "mixed";
  heldDays: number;
}

const CLASS_LABEL: Record<string, string> = {
  equity: "Shares and equity funds",
  fixed_income: "Bonds and fixed income",
  commodity: "Gold and commodities",
  real_estate: "Real estate",
  alternative_investment: "Alternatives",
  liquidity: "Cash-like",
};
const SUB_LABEL: Record<string, string> = {
  stock: "Stock",
  etf: "ETF",
  mutual_fund: "Mutual fund",
  bond: "Bond",
  cash: "Cash",
  precious_metal: "Precious metal",
  commodity: "Commodity",
  cryptocurrency: "Crypto",
  real_estate: "Real estate",
  private_equity: "Private equity",
  collectible: "Collectible",
  loan: "Loan",
};
const ASSET_OF: Record<string, string> = {
  stock: "equity",
  etf: "equity",
  mutual_fund: "equity",
  bond: "fixed_income",
  cash: "liquidity",
  precious_metal: "commodity",
  commodity: "commodity",
  cryptocurrency: "alternative_investment",
  real_estate: "real_estate",
  private_equity: "alternative_investment",
  collectible: "alternative_investment",
  loan: "fixed_income",
};

const bpText = (bp: number | null) => (bp === null ? "—" : `${bp >= 0 ? "+" : ""}${(bp / 100).toFixed(2)}%`);
const shortQty = (q: string) => q.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

export function InvestmentsPage() {
  const qc = useQueryClient();
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const accounts = useAccounts();
  const summary = useQuery({ queryKey: ["investments"], queryFn: () => api<Summary>("/api/investments") });
  const secs = useQuery({
    queryKey: ["securities"],
    queryFn: async () => (await api<{ securities: Sec[] }>("/api/securities")).securities,
  });
  const series = useQuery({
    queryKey: ["investments", "series"],
    queryFn: () =>
      api<{ points: { month: string; valueMinor: string }[] }>("/api/investments/series", {
        query: { months: 12 },
      }),
  });
  const sales = useQuery({
    queryKey: ["investments", "sales"],
    queryFn: async () => await api<{ rows: Sale[]; from: string }>("/api/investments/realized"),
  });
  const [trading, setTrading] = useState(false);
  const [addingSecurity, setAddingSecurity] = useState(false);
  const [pricing, setPricing] = useState<Sec | null>(null);
  const [splitting, setSplitting] = useState<Sec | null>(null);
  const [asTable, setAsTable] = useState(false);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["investments"] });
    await qc.invalidateQueries({ queryKey: ["securities"] });
    await invalidateMoney(qc);
  };
  const investAccounts = (accounts.data ?? []).filter(
    (a) => !a.archived && (a.kind === "investment" || a.kind === "crypto"),
  );
  const s = summary.data;
  const cur = s?.currency ?? DEFAULT_CURRENCY;
  const noData = s && s.holdings.length === 0;

  return (
    <>
      <PageHeader
        title={trl("Investments")}
        description={trl("What you hold, what it cost, and how it has done.")}
        actions={
          canWrite ? (
            <>
              <Button variant="secondary" onClick={() => setAddingSecurity(true)}>
                <Plus aria-hidden="true" /> Add a security
              </Button>
              <Button
                variant="primary"
                onClick={() => setTrading(true)}
                disabled={investAccounts.length === 0 || (secs.data ?? []).length === 0}
              >
                <Plus aria-hidden="true" /> Record a trade
              </Button>
            </>
          ) : null
        }
      />

      {summary.isPending ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          {s ? (
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Card className="p-4">
                <p className="text-sm text-muted-foreground">{trl("Value of holdings")}</p>
                <p className="tnum mt-1 text-xl font-semibold">
                  {fmt(BigInt(s.totals.holdingsValueMinor), cur)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Cost {fmt(BigInt(s.totals.costMinor), cur)}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-sm text-muted-foreground">{trl("Unrealised gain")}</p>
                <p
                  className={`tnum mt-1 text-xl font-semibold ${BigInt(s.totals.unrealisedMinor) < 0n ? "text-danger" : ""}`}
                >
                  {fmt(BigInt(s.totals.unrealisedMinor), cur)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Cash in accounts {fmt(BigInt(s.totals.cashMinor), cur)}
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-sm text-muted-foreground">{trl("Realised this year")}</p>
                <p className="tnum mt-1 text-xl font-semibold">
                  {fmt(BigInt(s.totals.realisedThisYearMinor), cur)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {fmt(BigInt(s.totals.shortTermMinor), cur)} short ·{" "}
                  {fmt(BigInt(s.totals.longTermMinor), cur)} long
                </p>
              </Card>
              <Card className="p-4">
                <p className="text-sm text-muted-foreground">Yearly return</p>
                <p className="tnum mt-1 text-xl font-semibold">{bpText(s.totals.annualReturnBp)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Dividends and interest {fmt(BigInt(s.totals.incomeThisYearMinor), cur)}
                </p>
              </Card>
            </div>
          ) : null}

          <Tabs defaultValue="holdings">
            <TabsList aria-label={trl("Investment views")}>
              <TabsTrigger value="holdings">{trl("Holdings")}</TabsTrigger>
              <TabsTrigger value="sales">{trl("Sales and gains")}</TabsTrigger>
              <TabsTrigger value="securities">{trl("Securities and prices")}</TabsTrigger>
              <TabsTrigger value="physical">{trl("Gold, bonds and deposits")}</TabsTrigger>
            </TabsList>

            <TabsContent value="holdings" className="mt-5 space-y-5 outline-none">
              {noData ? (
                <Card>
                  <EmptyState
                    icon={<LineChartIcon />}
                    title={trl("No holdings yet")}
                    description={
                      investAccounts.length === 0
                        ? "Add an investment account first (Accounts), then add a security and record your buys."
                        : "Add a security (a share, a fund, gold) and record your buys. Prices are entered by you, so nothing leaves this machine."
                    }
                  />
                </Card>
              ) : s ? (
                <>
                  <Card>
                    <CardBody className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[720px] text-sm">
                          <caption className="sr-only">{trl("Holdings")}</caption>
                          <thead>
                            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                              <th scope="col" className="px-4 py-3 font-medium">
                                {trl("Holding")}
                              </th>
                              <th scope="col" className="py-3 pr-3 text-right font-medium">
                                {trl("Units")}
                              </th>
                              <th scope="col" className="py-3 pr-3 text-right font-medium">
                                {trl("Avg cost")}
                              </th>
                              <th scope="col" className="py-3 pr-3 text-right font-medium">
                                {trl("Price")}
                              </th>
                              <th scope="col" className="py-3 pr-3 text-right font-medium">
                                {trl("Value")}
                              </th>
                              <th scope="col" className="py-3 pr-4 text-right font-medium">
                                {trl("Gain")}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {s.holdings.map((h) => (
                              <tr
                                key={`${h.accountId}-${h.securityId}`}
                                className="border-b border-border/60 last:border-0"
                              >
                                <td className="px-4 py-2.5">
                                  <span className="block font-medium">{h.ticker}</span>
                                  <span className="block text-xs text-muted-foreground">
                                    {h.name || SUB_LABEL[h.subClass]} · {h.accountName}
                                  </span>
                                </td>
                                <td className="tnum py-2.5 pr-3 text-right">{shortQty(h.qty)}</td>
                                <td className="tnum py-2.5 pr-3 text-right">{shortQty(h.avgCost)}</td>
                                <td className="tnum py-2.5 pr-3 text-right">
                                  {h.price ? shortQty(h.price) : "—"}
                                  {h.priceSource === "trade" ? (
                                    <span className="block text-xs text-muted-foreground">{trl("last trade")}</span>
                                  ) : h.priceSource === "none" ? (
                                    <span className="block text-xs text-warning">{trl("no price")}</span>
                                  ) : null}
                                </td>
                                <td className="tnum py-2.5 pr-3 text-right font-medium">
                                  {fmt(BigInt(h.valueMinor), h.currency)}
                                </td>
                                <td
                                  className={`tnum py-2.5 pr-4 text-right ${BigInt(h.gainMinor) < 0n ? "text-danger" : "text-success"}`}
                                >
                                  {fmt(BigInt(h.gainMinor), h.currency)}
                                  <span className="block text-xs">{bpText(h.gainBp)}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </CardBody>
                  </Card>

                  <div className="grid gap-5 lg:grid-cols-2">
                    <Card>
                      <CardBody>
                        <h2 className="text-sm font-semibold">{trl("Where it is")}</h2>
                        <ul className="mt-3 space-y-3">
                          {s.allocation.map((a) => (
                            <li key={a.assetClass}>
                              <div className="flex justify-between text-sm">
                                <span>{CLASS_LABEL[a.assetClass] ?? a.assetClass}</span>
                                <span className="tnum text-muted-foreground">
                                  {(a.weightBp / 100).toFixed(1)}%
                                </span>
                              </div>
                              <div className="mt-1">
                                <ProgressBar
                                  value={a.weightBp / 10000}
                                  tone="ok"
                                  label={`${CLASS_LABEL[a.assetClass] ?? a.assetClass}: ${(a.weightBp / 100).toFixed(1)}% of holdings`}
                                />
                              </div>
                            </li>
                          ))}
                        </ul>
                      </CardBody>
                    </Card>
                    <Card>
                      <CardBody>
                        <div className="flex items-center justify-between">
                          <h2 className="text-sm font-semibold">{trl("Last 12 months")}</h2>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-pressed={asTable}
                            onClick={() => setAsTable((v) => !v)}
                          >
                            {asTable ? "Show bars" : "Show as table"}
                          </Button>
                        </div>
                        <SeriesView points={series.data?.points ?? []} currency={cur} asTable={asTable} />
                      </CardBody>
                    </Card>
                  </div>
                </>
              ) : null}
            </TabsContent>

            <TabsContent value="sales" className="mt-5 space-y-5 outline-none">
              {s?.taxEstimate ? <TaxEstimate data={s.taxEstimate} currency={cur} /> : null}
              <Card>
                {(sales.data?.rows ?? []).length === 0 ? (
                  <EmptyState
                    icon={<Tag />}
                    title={trl("No sales this financial year")}
                    description={`Sales since ${sales.data ? dateLabel(sales.data.from) : "April"} appear here with their gain and holding period.`}
                  />
                ) : (
                  <CardBody className="p-0">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-sm">
                        <caption className="sr-only">{trl("Sales this financial year")}</caption>
                        <thead>
                          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                            <th scope="col" className="px-4 py-3 font-medium">
                              {trl("Sold")}
                            </th>
                            <th scope="col" className="py-3 pr-3 font-medium">
                              {trl("Holding")}
                            </th>
                            <th scope="col" className="py-3 pr-3 text-right font-medium">
                              {trl("Proceeds")}
                            </th>
                            <th scope="col" className="py-3 pr-3 text-right font-medium">
                              {trl("Cost")}
                            </th>
                            <th scope="col" className="py-3 pr-3 text-right font-medium">
                              {trl("Gain")}
                            </th>
                            <th scope="col" className="py-3 pr-4 font-medium">
                              {trl("Term")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {sales.data?.rows.map((r) => (
                            <tr key={r.tradeId} className="border-b border-border/60 last:border-0">
                              <td className="tnum whitespace-nowrap px-4 py-2 text-muted-foreground">
                                {dateLabel(r.date)}
                              </td>
                              <td className="py-2 pr-3">
                                {r.ticker} <span className="text-muted-foreground">× {shortQty(r.qty)}</span>
                              </td>
                              <td className="tnum py-2 pr-3 text-right">
                                {fmt(BigInt(r.proceedsMinor), r.currency)}
                              </td>
                              <td className="tnum py-2 pr-3 text-right">
                                {fmt(BigInt(r.costMinor), r.currency)}
                              </td>
                              <td
                                className={`tnum py-2 pr-3 text-right ${BigInt(r.gainMinor) < 0n ? "text-danger" : "text-success"}`}
                              >
                                {fmt(BigInt(r.gainMinor), r.currency)}
                                {r.gainAverageMinor && r.gainAverageMinor !== r.gainMinor ? (
                                  <span className="block text-xs font-normal text-muted-foreground">
                                    {trl("At average cost")}: {fmt(BigInt(r.gainAverageMinor), r.currency)}
                                  </span>
                                ) : null}
                              </td>
                              <td className="py-2 pr-4">
                                <Badge tone={r.term === "long" ? "success" : "neutral"}>
                                  {r.term === "long"
                                    ? "Long term"
                                    : r.term === "mixed"
                                      ? "Mixed"
                                      : "Short term"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardBody>
                )}
              </Card>
              <p className="mt-3 text-xs text-muted-foreground">
                {trl("Gains use first-in-first-out, the usual method for Indian capital gains. Terms are a guide (a year for shares and funds, two for the rest). This is not tax advice: check the figures with your accountant.")}
              </p>
            </TabsContent>

            <TabsContent value="securities" className="mt-5 outline-none">
              <Card>
                {(secs.data ?? []).length === 0 ? (
                  <EmptyState
                    icon={<Tag />}
                    title={trl("No securities yet")}
                    description={trl("Add the shares, funds or gold you hold so trades have something to refer to.")}
                  />
                ) : (
                  <ul className="divide-y divide-border">
                    {secs.data?.map((x) => (
                      <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <span className="min-w-0">
                          <span className="flex items-center gap-2 text-sm font-medium">
                            {x.ticker}
                            {x.exchange ? <Badge>{x.exchange}</Badge> : null}
                            <Badge tone="primary">{SUB_LABEL[x.subClass]}</Badge>
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {x.name || "—"} ·{" "}
                            {x.latestPrice
                              ? `${shortQty(x.latestPrice)} ${x.currency} on ${dateLabel(x.latestPriceDate ?? "")}`
                              : "no price recorded"}
                            {x.latestPrice && x.latestPriceDate && daysOld(x.latestPriceDate) > 7 ? (
                              <span className="text-warning">
                                {" "}
                                · {daysOld(x.latestPriceDate)} {trl("days old: the value may have moved")}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        {canWrite ? (
                          <span className="flex gap-1">
                            <Button size="sm" variant="secondary" onClick={() => setPricing(x)}>
                              {trl("Add price")}
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Record a split for ${x.ticker}`}
                              onClick={() => setSplitting(x)}
                            >
                              <Scissors />
                            </Button>
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </TabsContent>
            <TabsContent value="physical" className="mt-5 outline-none">
              <HoldingsPage embedded />
            </TabsContent>
          </Tabs>
        </>
      )}

      <Dialog open={trading} onOpenChange={setTrading}>
        <DialogContent title={trl("Record a trade")} side="right">
          <TradeForm
            accounts={investAccounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency }))}
            securities={(secs.data ?? []).filter((x) => !x.archived)}
            onDone={() => {
              setTrading(false);
              void refresh();
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={addingSecurity} onOpenChange={setAddingSecurity}>
        <DialogContent
          title={trl("Add a security")}
          description={trl("A share, a fund, a gold ETF, a coin: anything you buy in units.")}
          side="right"
        >
          <SecurityForm
            onDone={() => {
              setAddingSecurity(false);
              void refresh();
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={!!pricing} onOpenChange={(o) => !o && setPricing(null)}>
        <DialogContent
          title={pricing ? `Price of ${pricing.ticker}` : ""}
          description={trl("Enter what one unit is worth on a day. Holdings are valued at the latest price.")}
          side="right"
        >
          {pricing ? (
            <PriceForm
              sec={pricing}
              onDone={() => {
                setPricing(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!splitting} onOpenChange={(o) => !o && setSplitting(null)}>
        <DialogContent
          title={splitting ? `Split or bonus: ${splitting.ticker}` : ""}
          description={trl("2 for 1 gives two units for each one held. A 1:1 bonus is 2 for 1.")}
          side="right"
        >
          {splitting ? (
            <SplitForm
              sec={splitting}
              onDone={() => {
                setSplitting(null);
                void refresh();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function SeriesView({
  points,
  currency,
  asTable,
}: {
  points: { month: string; valueMinor: string }[];
  currency: string;
  asTable: boolean;
}) {
  const max = points.reduce((m, p) => (BigInt(p.valueMinor) > m ? BigInt(p.valueMinor) : m), 0n);
  if (asTable) {
    return (
      <table className="mt-3 w-full text-sm">
        <caption className="sr-only">{trl("Value of holdings at the end of each month")}</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.month} className="border-b border-border/60 last:border-0">
              <th scope="row" className="py-1.5 text-left font-normal text-muted-foreground">
                {monthLabel(p.month)}
              </th>
              <td className="tnum py-1.5 text-right">{fmt(BigInt(p.valueMinor), currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <ul className="mt-3 space-y-1.5" aria-label={trl("Value of holdings at the end of each month")}>
      {points.map((p) => (
        <li key={p.month} className="flex items-center gap-3 text-xs">
          <span className="w-16 shrink-0 text-muted-foreground">{monthLabel(p.month)}</span>
          <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: max > 0n ? `${Number((BigInt(p.valueMinor) * 1000n) / max) / 10}%` : "0%" }}
            />
          </span>
          <span className="tnum w-28 shrink-0 text-right">{fmt(BigInt(p.valueMinor), currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function TradeForm({
  accounts,
  securities,
  onDone,
}: {
  accounts: { id: string; name: string; currency: string }[];
  securities: Sec[];
  onDone: () => void;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const acct = accounts.find((a) => a.id === accountId);
  const usable = securities.filter((s) => s.currency === acct?.currency);
  const [securityId, setSecurityId] = useState("");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [fee, setFee] = useState<bigint | null>(null);
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/accounts/${accountId}/trades`, { method: "POST", body }),
    onSuccess: () => {
      toast.success("Trade recorded");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!accountId || !securityId) return setError("Choose the account and the security");
        if (!/^\d+(\.\d{1,8})?$/.test(qty) || Number(qty) <= 0)
          return setError("Units: a number above zero, like 10 or 2.5");
        if (!/^\d+(\.\d{1,8})?$/.test(price)) return setError("Price per unit: a number, like 1650.50");
        setError(undefined);
        save.mutate({ securityId, date, side, qty, price, feeMinor: (fee ?? 0n).toString() });
      }}
    >
      <Field label={trl("Account")} required>
        {(p) => (
          <Select
            {...p}
            value={accountId}
            onValueChange={(v) => {
              setAccountId(v);
              setSecurityId("");
            }}
            options={accounts.map((a) => ({ value: a.id, label: a.name }))}
          />
        )}
      </Field>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{trl("What happened")}</legend>
        <div
          className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1"
          role="radiogroup"
          aria-label={trl("Buy or sell")}
        >
          {(["buy", "sell"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={side === v}
              onClick={() => setSide(v)}
              className={`min-h-11 cursor-pointer rounded text-sm font-medium sm:min-h-9 ${side === v ? "bg-card text-foreground shadow-card" : "text-muted-foreground"}`}
            >
              {v === "buy" ? "Bought" : "Sold"}
            </button>
          ))}
        </div>
      </fieldset>
      <Field
        label={trl("Security")}
        required
        help={
          usable.length === 0
            ? `Add a security priced in ${acct?.currency ?? "this currency"} first.`
            : undefined
        }
      >
        {(p) => (
          <Select
            {...p}
            value={securityId}
            onValueChange={setSecurityId}
            options={usable.map((s) => ({
              value: s.id,
              label: `${s.ticker}${s.name ? ` · ${s.name}` : ""}`,
            }))}
            placeholder={trl("Choose a security")}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trl("Units")} required>
          {(p) => <Input {...p} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />}
        </Field>
        <Field label={trl("Price per unit")} required>
          {(p) => (
            <Input {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          )}
        </Field>
        <Field label={trl("Date")} required>
          {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label={trl("Brokerage and charges")} help="Optional.">
          {(p) => (
            <MoneyInput
              {...p}
              valueMinor={fee}
              currency={acct?.currency ?? DEFAULT_CURRENCY}
              onChange={setFee}
            />
          )}
        </Field>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Record")}
        </Button>
      </div>
    </form>
  );
}

function SecurityForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const [ticker, setTicker] = useState("");
  const [name, setName] = useState("");
  const [subClass, setSubClass] = useState("stock");
  const [exchange, setExchange] = useState("");
  const [isin, setIsin] = useState("");
  const [currency, setCurrency] = useState(me.data?.household.currency ?? DEFAULT_CURRENCY);
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api("/api/securities", { method: "POST", body }),
    onSuccess: () => {
      toast.success("Security added");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ticker.trim()) return setError("Enter the ticker or scheme name");
        setError(undefined);
        save.mutate({
          ticker: ticker.trim(),
          name,
          subClass,
          assetClass: ASSET_OF[subClass] ?? "equity",
          exchange,
          isin: isin.replace(/\s+/g, ""),
          currency,
        });
      }}
    >
      <Field label={trl("Ticker or short name")} required error={error}>
        {(p) => (
          <Input
            {...p}
            value={ticker}
            onChange={(e) => setTicker(e.target.value)}
            maxLength={30}
            autoFocus
            placeholder={trl("INFY, NIFTYBEES, HDFC Flexi Cap")}
          />
        )}
      </Field>
      <Field label={trl("Full name")}>
        {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />}
      </Field>
      <Field label={trl("ISIN (optional)")} help={trl("The 12-character code on your contract note or statement, like INE002A01018. It lets imports find this security however a broker spells it.")}>
        {(p) => <Input {...p} value={isin} onChange={(e) => setIsin(e.target.value.toUpperCase())} maxLength={14} className="tnum" />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={trl("Kind")}>
          {(p) => (
            <Select
              {...p}
              value={subClass}
              onValueChange={setSubClass}
              options={Object.entries(SUB_LABEL).map(([value, label]) => ({ value, label }))}
            />
          )}
        </Field>
        <Field label={trl("Exchange")}>
          {(p) => (
            <Input
              {...p}
              value={exchange}
              onChange={(e) => setExchange(e.target.value.toUpperCase())}
              maxLength={20}
              placeholder="NSE"
            />
          )}
        </Field>
        <Field label={trl("Currency")}>
          {(p) => (
            <Input
              {...p}
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              maxLength={3}
            />
          )}
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Add")}
        </Button>
      </div>
    </form>
  );
}

function PriceForm({ sec, onDone }: { sec: Sec; onDone: () => void }) {
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/securities/${sec.id}/prices`, { method: "POST", body }),
    onSuccess: () => {
      toast.success("Price saved");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^\d+(\.\d{1,8})?$/.test(price) || Number(price) <= 0)
          return setError("Enter a price above zero, like 1650.50");
        setError(undefined);
        save.mutate({ prices: [{ date, price }] });
      }}
    >
      <Field label={`Price of one unit (${sec.currency})`} required error={error}>
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            autoFocus
          />
        )}
      </Field>
      <Field label={trl("On")} required>
        {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
      </Field>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Save price")}
        </Button>
      </div>
    </form>
  );
}

function SplitForm({ sec, onDone }: { sec: Sec; onDone: () => void }) {
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [num, setNum] = useState("2");
  const [den, setDen] = useState("1");
  const [error, setError] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/securities/${sec.id}/splits`, { method: "POST", body }),
    onSuccess: () => {
      toast.success("Split recorded");
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(num);
        const d = Number(den);
        if (!Number.isInteger(n) || !Number.isInteger(d) || n < 1 || d < 1 || n === d)
          return setError("Enter two different whole numbers");
        setError(undefined);
        save.mutate({ date, num: n, den: d });
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label={trl("New units")}>
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={num}
              onChange={(e) => setNum(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </Field>
        <Field label={trl("For every old units")} error={error}>
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={den}
              onChange={(e) => setDen(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </Field>
      </div>
      <Field label={trl("Effective date")} required>
        {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
      </Field>
      <p className="text-sm text-muted-foreground">
        {trl("Prices before this date stay as entered; re-enter them if you want them on the new scale.")}
      </p>
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Record split")}
        </Button>
      </div>
    </form>
  );
}
