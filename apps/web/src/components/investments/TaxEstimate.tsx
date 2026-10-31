import { Card, CardBody } from "@/components/ui/card";
import { trl } from "@/lib/i18n";
import { dateLabel, fmt } from "@/lib/money";

export interface TaxEstimateData {
  asOf: string;
  equityShortMinor: string;
  equityLongMinor: string;
  otherLongMinor: string;
  slabMinor: string;
  vdaMinor: string;
  exemptMinor: string;
  taxMinor: string;
  carriedLossMinor: string;
  stepUpLots: number;
}

/** An estimate of the tax on this year's sales, in plain words. Shown only when the household switched it on in Settings. */
export function TaxEstimate({ data, currency }: { data: TaxEstimateData; currency: string }) {
  const rows: [string, string][] = [
    [trl("Shares and equity funds held up to a year (20%)"), data.equityShortMinor],
    [trl("Shares and equity funds held longer (12.5% above the yearly free amount)"), data.equityLongMinor],
    [trl("Other things held long enough (12.5%)"), data.otherLongMinor],
    [trl("Crypto (30%, losses cannot be set off)"), data.vdaMinor],
    [trl("Added to your income and taxed at your slab"), data.slabMinor],
  ];
  return (
    <Card>
      <CardBody className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">{trl("Estimated tax on this year's sales")}</h3>
          <p className="tnum mt-1 text-xl font-semibold">{fmt(BigInt(data.taxMinor), currency)}</p>
          <p className="text-xs text-muted-foreground">
            {trl("Before surcharge and cess, and not counting the amount taxed at your slab.")}
          </p>
        </div>
        <dl className="grid gap-1 text-sm">
          {rows
            .filter(([, v]) => BigInt(v) !== 0n)
            .map(([label, v]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="tnum">{fmt(BigInt(v), currency)}</dd>
              </div>
            ))}
          {BigInt(data.exemptMinor) > 0n ? (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{trl("Long-term equity gain with no tax this year")}</dt>
              <dd className="tnum">{fmt(BigInt(data.exemptMinor), currency)}</dd>
            </div>
          ) : null}
          {BigInt(data.carriedLossMinor) > 0n ? (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{trl("Loss left over to carry forward")}</dt>
              <dd className="tnum">{fmt(BigInt(data.carriedLossMinor), currency)}</dd>
            </div>
          ) : null}
        </dl>
        {data.stepUpLots > 0 ? (
          <p className="text-xs text-muted-foreground">
            {trl(
              "Some shares were bought before 1 February 2018. Their cost for tax may be higher than the cost recorded here; ask your accountant.",
            )}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {trl("An estimate from the rates as on {date}, not tax advice. Check it with your accountant before using it in a return.", {
            date: dateLabel(data.asOf),
          })}
        </p>
      </CardBody>
    </Card>
  );
}
