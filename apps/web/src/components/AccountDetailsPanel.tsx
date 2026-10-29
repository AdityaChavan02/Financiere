import { useQuery } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";

import { trl } from "@/lib/i18n";
interface Detail {
  field: string;
  value: string;
  masked: boolean;
  isCurrent: boolean;
  firstSeen: string;
  lastSeen: string;
}

const LABEL: Record<string, string> = {
  holderName: "Account holder",
  jointHolders: "Joint holders",
  accountNumber: "Account number",
  customerId: "Customer ID",
  branch: "Branch",
  address: "Address on the statement",
  city: "City",
  state: "State",
  postcode: "PIN code",
  phone: "Phone number",
  email: "Email",
  ifsc: "IFSC",
  micr: "MICR",
  accountOpenDate: "Account opened",
  accountStatus: "Status",
  odLimit: "Overdraft limit",
  nomination: "Nomination",
  bankContact: "Bank helpline",
};
const ORDER = Object.keys(LABEL);

/**
 * What the bank printed on this account's statements, read when they were imported. Sensitive values are shown with
 * only their last characters until the person asks to see them (and that request is written to the audit log); a value
 * that changed keeps its earlier versions under "earlier values". Nothing here can be edited: it is the bank's own text.
 */
export function AccountDetailsPanel({ accountId, canReveal }: { accountId: string; canReveal: boolean }) {
  const [reveal, setReveal] = useState(false);
  const [history, setHistory] = useState(false);
  const q = useQuery({
    queryKey: ["statement-details", accountId, reveal, history],
    queryFn: () =>
      api<{ details: Detail[] }>(`/api/accounts/${accountId}/statement-details`, {
        query: { reveal: reveal ? "1" : undefined, history: history ? "1" : undefined },
      }),
  });
  const all = (q.data?.details ?? []).slice().sort((a, b) => ORDER.indexOf(a.field) - ORDER.indexOf(b.field));
  if (q.isLoading || all.length === 0) return null;
  const current = all.filter((d) => d.isCurrent);
  const earlier = all.filter((d) => !d.isCurrent);

  return (
    <section aria-label={trl("Details from your statements")} className="mb-5 rounded-xl border border-border p-4" data-testid="account-details">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{trl("What your bank prints")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {trl("Read from your statements and kept encrypted on this computer. Account numbers and contact details show only their last characters until you ask.")}
          </p>
        </div>
        {canReveal ? (
          <Button size="sm" variant="secondary" aria-pressed={reveal} onClick={() => setReveal((r) => !r)}>
            {reveal ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {reveal ? "Hide" : "Show all"}
          </Button>
        ) : null}
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {current.map((d) => (
          <div key={`${d.field}-${d.firstSeen}`} className="contents">
            <dt className="text-muted-foreground">{LABEL[d.field] ?? d.field}</dt>
            <dd className="break-words">{d.value}</dd>
          </div>
        ))}
      </dl>
      {history || earlier.length > 0 ? null : (
        <button type="button" className="mt-3 text-xs text-muted-foreground underline underline-offset-2" onClick={() => setHistory(true)}>
          {trl("Show earlier values")}
        </button>
      )}
      {earlier.length > 0 ? (
        <div className="mt-3 border-t border-border pt-3">
          <p className="text-xs font-medium">{trl("Earlier values")}</p>
          <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
            {earlier.map((d) => (
              <li key={`${d.field}-${d.firstSeen}-${d.lastSeen}`}>
                {LABEL[d.field] ?? d.field}: {d.value} ({dateLabel(d.firstSeen)} to {dateLabel(d.lastSeen)})
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
