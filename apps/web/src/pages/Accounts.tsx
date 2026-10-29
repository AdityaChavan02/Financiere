import { AccountInput, DEFAULT_CURRENCY } from "@financer/core";
import {
  Archive,
  ArrowLeftRight,
  Banknote,
  Bitcoin,
  Car,
  CircleMinus,
  CirclePlus,
  CreditCard,
  Home,
  Landmark,
  LineChart,
  Lock,
  Plus,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  detailsFromFacts,
  ExchangeRatesCard,
  type Facts,
  factsFromDetails,
  LIABILITY_KINDS,
  LoanPlanBody,
  SubtypeSelect,
  TypeFields,
  VALUATION_KINDS,
  ValueDialogBody,
} from "@/components/AccountExtras";
import { AccountSharingBody } from "@/components/AccountSharing";
import { BankLogo } from "@/components/BankLogo";
import { AccountDetailsPanel } from "@/components/AccountDetailsPanel";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { MoneyInput, MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, Skeleton } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, useAccounts, useMe, useMoneyMutation, usePeople } from "@/lib/queries";
import type { Account } from "@/lib/types";

import { trl } from "@/lib/i18n";
const KINDS: { value: Account["kind"]; label: string; icon: typeof Landmark }[] = [
  { value: "bank", label: "Bank account", icon: Landmark },
  { value: "cash", label: "Cash", icon: Banknote },
  { value: "credit_card", label: "Credit card", icon: CreditCard },
  { value: "loan", label: "Loan", icon: Wallet },
  { value: "investment", label: "Investment", icon: LineChart },
  { value: "crypto", label: "Crypto", icon: Bitcoin },
  { value: "property", label: "Property", icon: Home },
  { value: "vehicle", label: "Vehicle", icon: Car },
  { value: "other_asset", label: "Other asset", icon: CirclePlus },
  { value: "other_liability", label: "Other debt", icon: CircleMinus },
  { value: "other", label: "Other", icon: Wallet },
];
const kindMeta = (k: string) =>
  KINDS.find((x) => x.value === k) ?? (KINDS[KINDS.length - 1] as (typeof KINDS)[number]);

export function AccountsPage() {
  const accounts = useAccounts();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<Account | null>(null);
  const [transfer, setTransfer] = useState(false);
  const [valuing, setValuing] = useState<Account | null>(null);
  const [planning, setPlanning] = useState<Account | null>(null);
  const [sharing, setSharing] = useState<Account | null>(null);
  const [statements, setStatements] = useState<Account | null>(null);
  const me = useMe();
  const canWrite = me.data?.user.role !== "viewer";
  const creating = params.get("new") === "1";
  const list = accounts.data ?? [];
  const active = list.filter((a) => !a.archived);
  const archived = list.filter((a) => a.archived);

  return (
    <>
      <PageHeader
        title={trl("Accounts")}
        description={trl("Everywhere your money lives.")}
        actions={
          <>
            {active.length >= 2 ? (
              <Button variant="secondary" onClick={() => setTransfer(true)}>
                <ArrowLeftRight aria-hidden="true" /> Transfer
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => setParams({ new: "1" })}>
              <Plus aria-hidden="true" /> Add account
            </Button>
          </>
        }
      />

      {accounts.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label={trl("Loading accounts")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Landmark />}
            title={trl("No accounts yet")}
            description={trl("Add a bank account, a card or cash to start tracking.")}
            action={
              <Button variant="primary" onClick={() => setParams({ new: "1" })}>
                <Plus aria-hidden="true" /> Add your first account
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {active.map((a) => (
              <AccountCard
                key={a.id}
                account={a}
                onEdit={() => setEditing(a)}
                onValue={() => setValuing(a)}
                onPlan={() => setPlanning(a)}
                onShare={() => setSharing(a)}
                onStatements={() => setStatements(a)}
              />
            ))}
          </ul>
          {archived.length > 0 ? (
            <section aria-label={trl("Archived accounts")} className="mt-8">
              <h2 className="mb-3 text-sm font-medium text-muted-foreground">{trl("Archived")}</h2>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {archived.map((a) => (
                  <AccountCard
                    key={a.id}
                    account={a}
                    onEdit={() => setEditing(a)}
                    onValue={() => setValuing(a)}
                    onPlan={() => setPlanning(a)}
                    onShare={() => setSharing(a)}
                    onStatements={() => setStatements(a)}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      <ExchangeRatesCard canWrite={canWrite} />

      <Dialog open={!!valuing} onOpenChange={(o) => !o && setValuing(null)}>
        <DialogContent
          title={
            valuing
              ? VALUATION_KINDS.has(valuing.kind)
                ? `Update value: ${valuing.name}`
                : `Reconcile: ${valuing.name}`
              : ""
          }
          side="right"
        >
          {valuing ? <ValueDialogBody account={valuing} onDone={() => setValuing(null)} /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!statements} onOpenChange={(o) => !o && setStatements(null)}>
        <DialogContent
          title={statements ? `Statements for ${statements.name}` : ""}
          description={trl("Keep the bank's statements with the account they belong to.")}
          side="right"
        >
          {statements ? <AccountDetailsPanel accountId={statements.id} canReveal={me.data?.user.role !== "viewer"} /> : null}
          {statements ? <DocumentsPanel accountId={statements.id} defaultType="statement" /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!sharing} onOpenChange={(o) => !o && setSharing(null)}>
        <DialogContent
          title={sharing ? `Who can see ${sharing.name}` : ""}
          description={trl("Private accounts are hidden, with everything in them, from everyone you do not choose.")}
        >
          {sharing ? <AccountSharingBody account={sharing} onDone={() => setSharing(null)} /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={!!planning} onOpenChange={(o) => !o && setPlanning(null)}>
        <DialogContent
          title={planning ? `Repayment plan: ${planning.name}` : ""}
          side="right"
          className="max-w-2xl"
        >
          {planning ? <LoanPlanBody account={planning} /> : null}
        </DialogContent>
      </Dialog>

      <Dialog open={creating} onOpenChange={(o) => !o && setParams({}, { replace: true })}>
        <DialogContent title={trl("Add an account")} description={trl("You can change any of this later.")} side="right">
          <AccountForm onDone={() => setParams({}, { replace: true })} />
        </DialogContent>
      </Dialog>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent title={trl("Edit account")} side="right">
          {editing ? <AccountForm initial={editing} onDone={() => setEditing(null)} /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={transfer} onOpenChange={setTransfer}>
        <DialogContent
          title={trl("Transfer between accounts")}
          description={trl("Moves money without counting it as income or spending.")}
          side="right"
        >
          <TransferForm accounts={active} onDone={() => setTransfer(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function AccountCard({
  account: a,
  onEdit,
  onValue,
  onPlan,
  onShare,
  onStatements,
}: {
  account: Account;
  onEdit: () => void;
  onValue: () => void;
  onPlan: () => void;
  onShare: () => void;
  onStatements: () => void;
}) {
  const meta = kindMeta(a.kind);
  const liability = LIABILITY_KINDS.has(a.kind);
  const valued = VALUATION_KINDS.has(a.kind);
  const limit = typeof a.details.creditLimitMinor === "string" ? BigInt(a.details.creditLimitMinor) : null;
  const owedMinor = BigInt(a.balanceMinor) < 0n ? -BigInt(a.balanceMinor) : 0n;
  return (
    <li>
      <Card className="flex h-full flex-col p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-text"
              aria-hidden="true"
            >
              <meta.icon className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">{a.name}</h2>
              <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                <BankLogo name={a.institution} className="size-4" />
                <span className="truncate">
                  {a.institution || meta.label}
                  {a.last4 ? ` ····${a.last4}` : ""}
                </span>
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {a.visibility === "private" ? (
              <Badge tone="primary">
                <Lock className="size-3" aria-hidden="true" /> Private
              </Badge>
            ) : null}
            {a.archived ? (
              <Badge>
                <Archive className="size-3" aria-hidden="true" /> Archived
              </Badge>
            ) : null}
          </div>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">{liability ? "Owed" : "Balance"}</p>
        <p className="tnum text-xl font-semibold tracking-tight">
          <MoneyText minor={a.balanceMinor} currency={a.currency} tone="auto" className="font-semibold" />
        </p>
        {a.kind === "credit_card" && limit && limit > 0n ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {Math.min(100, Number((owedMinor * 100n) / limit))}% of the limit used
          </p>
        ) : null}
        {valued ? (
          <p className="mt-1 text-xs text-muted-foreground">{trl("Value you entered, not a running total")}</p>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            {a.transactionCount} transaction{a.transactionCount === 1 ? "" : "s"}
            {a.lastActivity ? ` · last ${dateLabel(a.lastActivity)}` : ""}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2 pt-1">
          {valued ? (
            <Button size="sm" variant="secondary" className="flex-1" onClick={onValue}>
              {trl("Update value")}
            </Button>
          ) : (
            <Button asChild size="sm" variant="secondary" className="flex-1">
              <Link to={`/transactions?account=${a.id}`}>{trl("View activity")}</Link>
            </Button>
          )}
          {a.kind === "loan" ? (
            <Button size="sm" variant="secondary" onClick={onPlan}>
              {trl("Plan")}
            </Button>
          ) : null}
          {!valued ? (
            <Button size="sm" variant="ghost" onClick={onValue}>
              {trl("Reconcile")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={onShare} aria-label={`Who can see ${a.name}`}>
            {trl("Sharing")}
          </Button>
          <Button size="sm" variant="ghost" onClick={onStatements} aria-label={`Statements for ${a.name}`}>
            {trl("Statements")}
          </Button>
          {a.visibility === "private" && a.ownerUserId !== null && !a.canEdit ? null : (
            <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${a.name}`}>
              {trl("Edit")}
            </Button>
          )}
        </div>
      </Card>
    </li>
  );
}

function AccountForm({ initial, onDone }: { initial?: Account; onDone: () => void }) {
  const me = useMe();
  const home = me.data?.household.currency ?? DEFAULT_CURRENCY;
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<Account["kind"]>(initial?.kind ?? "bank");
  const [currency, setCurrency] = useState(initial?.currency ?? home);
  const [institution, setInstitution] = useState(initial?.institution ?? "");
  const [last4, setLast4] = useState(initial?.last4 ?? "");
  const [opening, setOpening] = useState<bigint | null>(initial ? BigInt(initial.openingBalanceMinor) : 0n);
  const [negative, setNegative] = useState(initial ? BigInt(initial.openingBalanceMinor) < 0n : false);
  const [openingDate, setOpeningDate] = useState(
    initial?.openingDate ?? new Date().toLocaleDateString("en-CA"),
  );
  const [archived, setArchived] = useState(initial?.archived ?? false);
  const [subtype, setSubtype] = useState(initial?.subtype ?? "");
  const [facts, setFacts] = useState<Facts>(
    initial ? factsFromDetails(initial.kind, initial.details, initial.currency) : {},
  );
  const [excludeFromReports, setExcludeFromReports] = useState(initial?.excludeFromReports ?? false);
  const people = usePeople();
  const [ownerPersonId, setOwnerPersonId] = useState(initial?.ownerPersonId ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | undefined>();

  const save = useMoneyMutation(
    (body: Record<string, unknown>) =>
      initial
        ? api(`/api/accounts/${initial.id}`, { method: "PATCH", body })
        : api("/api/accounts", { method: "POST", body }),
    { success: initial ? "Account updated" : "Account added" },
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const abs = opening === null ? null : opening < 0n ? -opening : opening;
    const signed = abs === null ? null : negative ? -abs : abs;
    const built = detailsFromFacts(kind, facts, currency);
    if ("error" in built) {
      setFormError(built.error);
      return;
    }
    const body = {
      subtype,
      details: built.details,
      excludeFromReports,
      name,
      kind,
      currency,
      institution,
      last4,
      openingBalanceMinor: (signed ?? 0n).toString(),
      openingDate,
      ownerPersonId: ownerPersonId || null,
      ...(initial ? { archived } : {}),
    };
    const parsed = AccountInput.safeParse(body);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      setErrors(next);
      return;
    }
    if (opening === null) {
      setErrors({ opening: "Enter an amount, or 0" });
      return;
    }
    setErrors({});
    setFormError(undefined);
    save.mutate(body, { onSuccess: onDone, onError: (err) => setFormError(errorMessage(err)) });
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field
        label={trl("Name")}
        required
        error={errors.name}
        help="For example: HDFC Savings, Wallet, ICICI Amazon card."
      >
        {(p) => (
          <Input {...p} value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={80} />
        )}
      </Field>
      <Field label={trl("Type")} required>
        {(p) => (
          <Select
            {...p}
            value={kind}
            onValueChange={(v) => {
              setKind(v as Account["kind"]);
              setSubtype("");
              setFacts({});
              if (LIABILITY_KINDS.has(v)) setNegative(true);
            }}
            options={KINDS.map((k) => ({ value: k.value, label: k.label }))}
          />
        )}
      </Field>
      <SubtypeSelect kind={kind} value={subtype} onChange={setSubtype} />
      <TypeFields kind={kind} facts={facts} setFacts={setFacts} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trl("Bank or provider")}>
          {(p) => (
            <Input
              {...p}
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              maxLength={80}
            />
          )}
        </Field>
        <Field label={trl("Last 4 digits")} error={errors.last4}>
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              maxLength={4}
              value={last4}
              onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={trl("Currency")}
          required
          error={errors.currency}
          help={
            initial && initial.transactionCount > 0 ? "Fixed once an account has transactions." : undefined
          }
        >
          {(p) => (
            <Input
              {...p}
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              maxLength={3}
              disabled={!!initial && initial.transactionCount > 0}
            />
          )}
        </Field>
        <Field
          label={trl("Balance on the start date")}
          error={errors.opening ?? errors.openingBalanceMinor}
          help={
            LIABILITY_KINDS.has(kind) ? "Enter what you owe as a positive number and tick “owed”." : undefined
          }
        >
          {(p) => (
            <MoneyInput
              {...p}
              valueMinor={opening === null ? null : opening < 0n ? -opening : opening}
              currency={currency}
              onChange={setOpening}
            />
          )}
        </Field>
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={negative}
          onChange={(e) => setNegative(e.target.checked)}
        />
        This balance is owed or overdrawn (negative)
      </label>
      {(people.data ?? []).length > 0 ? (
        <Field label={trl("Belongs to")} help="Optional. Shows this account on that person’s page.">
          {(p) => (
            <Select
              {...p}
              value={ownerPersonId}
              onValueChange={setOwnerPersonId}
              options={(people.data ?? [])
                .filter((x) => x.active)
                .map((x) => ({ value: x.id, label: x.name }))}
              allowEmpty
              emptyLabel={trl("Shared / not set")}
              placeholder={trl("Shared / not set")}
            />
          )}
        </Field>
      ) : null}
      <Field
        label={trl("Start date")}
        required
        error={errors.openingDate}
        help="The balance above is as of this day."
      >
        {(p) => (
          <Input {...p} type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
        )}
      </Field>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={excludeFromReports}
          onChange={(e) => setExcludeFromReports(e.target.checked)}
        />
        Leave out of net worth and reports (an account you only keep an eye on)
      </label>
      {initial ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-[var(--primary)]"
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          Archive this account (hide it, keep its history)
        </label>
      ) : null}
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {initial ? "Save changes" : "Add account"}
        </Button>
      </div>
    </form>
  );
}

function TransferForm({ accounts, onDone }: { accounts: Account[]; onDone: () => void }) {
  const [from, setFrom] = useState(accounts[0]?.id ?? "");
  const [to, setTo] = useState(accounts[1]?.id ?? "");
  const [amount, setAmount] = useState<bigint | null>(null);
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [error, setError] = useState<string | undefined>();
  const currency = accounts.find((a) => a.id === from)?.currency ?? DEFAULT_CURRENCY;
  const save = useMoneyMutation(
    (body: object) => api("/api/transactions/transfers", { method: "POST", body }),
    { success: "Transfer recorded" },
  );
  const options = accounts.map((a) => ({ value: a.id, label: a.name }));

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!from || !to || from === to) return setError("Choose two different accounts");
        if (!amount || amount <= 0n) return setError("Enter an amount greater than zero");
        setError(undefined);
        save.mutate(
          { fromAccountId: from, toAccountId: to, postedOn: date, amountMinor: amount.toString() },
          { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) },
        );
      }}
    >
      <Field label={trl("From")} required>
        {(p) => <Select {...p} value={from} onValueChange={setFrom} options={options} />}
      </Field>
      <Field label={trl("To")} required>
        {(p) => <Select {...p} value={to} onValueChange={setTo} options={options} />}
      </Field>
      <Field label={trl("Amount")} required>
        {(p) => <MoneyInput {...p} valueMinor={amount} currency={currency} onChange={setAmount} />}
      </Field>
      <Field label={trl("Date")} required>
        {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
      </Field>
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
          {trl("Record transfer")}
        </Button>
      </div>
    </form>
  );
}
