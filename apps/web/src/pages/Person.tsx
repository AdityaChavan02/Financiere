import { Copy, Eye, EyeOff, Lock, Pencil } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Skeleton } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { errorMessage, useFamilyMutation, useMe, usePeople, usePerson } from "@/lib/queries";
import type { Person, PersonDetails } from "@/lib/types";
import { ageLabel, RELATIONSHIPS } from "./People";

import { trl } from "@/lib/i18n";
function mask(v: string): string {
  return v.length <= 4 ? "••••" : `${"•".repeat(Math.max(4, v.length - 4))}${v.slice(-4)}`;
}

export function PersonPage() {
  const { id } = useParams();
  const person = usePerson(id);
  const people = usePeople();
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const isAdmin = me.data?.user.role === "owner" || me.data?.user.role === "admin";

  if (person.isPending) return <Skeleton className="h-64" />;
  if (person.isError || !person.data) {
    return (
      <EmptyState
        icon={<Lock />}
        title={trl("Person not found")}
        description={trl("They may have been removed, or you may not have access.")}
        action={
          <Button asChild>
            <Link to="/people">{trl("Back to family")}</Link>
          </Button>
        }
      />
    );
  }
  const { person: p, details, accounts } = person.data;
  const nameOf = (pid: string | null) =>
    pid ? (people.data ?? []).find((x) => x.id === pid)?.name : undefined;
  const rel = RELATIONSHIPS.find(([v]) => v === p.relationship)?.[1] ?? p.relationship;
  const warn = (date: string | null) => {
    if (!date) return null;
    const days = Math.round((new Date(date).getTime() - Date.now()) / 86_400_000);
    return days < 0 ? "danger" : days < 90 ? "warning" : null;
  };

  return (
    <>
      <PageHeader
        title={p.name}
        description={[rel, ageLabel(p), p.hasLogin ? "Has a login" : ""].filter(Boolean).join(" · ")}
        actions={
          <>
            <Button asChild variant="ghost">
              <Link to="/people">{trl("All family")}</Link>
            </Button>
            {p.canSeeDetails ? (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={trl("Identity and contact")}
            description={p.canSeeDetails ? "Encrypted on your server." : undefined}
          />
          <CardBody>
            {details ? (
              <dl className="divide-y divide-border">
                <Row label="PAN" value={details.pan} secret />
                <Row
                  label={trl("Aadhaar (last 4)")}
                  value={details.aadhaarLast4 ? `XXXX XXXX ${details.aadhaarLast4}` : ""}
                />
                <Row
                  label={trl("Passport")}
                  value={details.passportNo}
                  secret
                  extra={p.passportExpiry ? `Expires ${dateLabel(p.passportExpiry)}` : undefined}
                  tone={warn(p.passportExpiry)}
                />
                <Row
                  label={trl("Driving licence")}
                  value={details.licenceNo}
                  secret
                  extra={p.licenceExpiry ? `Expires ${dateLabel(p.licenceExpiry)}` : undefined}
                  tone={warn(p.licenceExpiry)}
                />
                <Row label={trl("Phone")} value={details.phone} />
                <Row label={trl("Address")} value={details.address} />
                {Object.entries(details.otherIds).map(([k, v]) => (
                  <Row key={k} label={k} value={v} secret />
                ))}
                {details.notes ? <Row label={trl("Notes")} value={details.notes} /> : null}
              </dl>
            ) : (
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {p.name}’s identity details and documents are visible to {p.name.split(" ")[0]}, their parents
                and administrators.
              </p>
            )}
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title={trl("Family")} />
            <CardBody>
              <dl className="divide-y divide-border text-sm">
                <LinkRow label={trl("Father")} person={nameOf(p.fatherId)} id={p.fatherId} />
                <LinkRow label={trl("Mother")} person={nameOf(p.motherId)} id={p.motherId} />
                <LinkRow label={trl("Spouse")} person={nameOf(p.spouseId)} id={p.spouseId} />
              </dl>
              {isAdmin ? (
                <FamilyLinksEditor person={p} others={(people.data ?? []).filter((x) => x.id !== p.id)} />
              ) : null}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={trl("Accounts")} description={trl("Accounts that belong to this person.")} />
            <CardBody>
              {accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {trl("None yet. Choose this person as the owner when you add or edit an account.")}
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {accounts.map((a) => (
                    <li key={a.id} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
                      <Link
                        to={`/transactions?account=${a.id}`}
                        className="truncate font-medium hover:underline"
                      >
                        {a.name}
                      </Link>
                      <MoneyText minor={a.balanceMinor} currency={a.currency} tone="plain" />
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>

        <Card className="lg:col-span-2">
          <CardHeader title={trl("Documents")} />
          <CardBody>
            {p.canSeeDetails ? (
              <DocumentsPanel personId={p.id} />
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Lock className="size-4" aria-hidden="true" /> Documents are private to {p.name.split(" ")[0]}{" "}
                and their parents.
              </p>
            )}
          </CardBody>
        </Card>
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent title={`Edit ${p.name}`} side="right">
          {details ? <EditPersonForm person={p} details={details} onDone={() => setEditing(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({
  label,
  value,
  secret,
  extra,
  tone,
}: {
  label: string;
  value: string;
  secret?: boolean;
  extra?: string;
  tone?: "danger" | "warning" | null;
}) {
  const [shown, setShown] = useState(false);
  if (!value) return null;
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1.5 text-right">
        <span className="min-w-0 break-words">
          <span className="tnum font-medium">{secret && !shown ? mask(value) : value}</span>
          {extra ? (
            <Badge tone={tone ?? "neutral"} className="ml-2">
              {extra}
            </Badge>
          ) : null}
        </span>
        {secret ? (
          <>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-pressed={shown}
              aria-label={`${shown ? "Hide" : "Show"} ${label}`}
              onClick={() => setShown((s) => !s)}
            >
              {shown ? <EyeOff /> : <Eye />}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={`Copy ${label}`}
              onClick={() =>
                void navigator.clipboard.writeText(value).then(() => toast.success(`${label} copied`))
              }
            >
              <Copy />
            </Button>
          </>
        ) : null}
      </dd>
    </div>
  );
}

function LinkRow({ label, person, id }: { label: string; person?: string; id: string | null }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">
        {id && person ? (
          <Link className="hover:underline" to={`/people/${id}`}>
            {person}
          </Link>
        ) : (
          <span className="font-normal text-muted-foreground">{trl("Not set")}</span>
        )}
      </dd>
    </div>
  );
}

function FamilyLinksEditor({ person, others }: { person: Person; others: Person[] }) {
  const [open, setOpen] = useState(false);
  const [fatherId, setFatherId] = useState(person.fatherId ?? "");
  const [motherId, setMotherId] = useState(person.motherId ?? "");
  const [spouseId, setSpouseId] = useState(person.spouseId ?? "");
  const [relationship, setRelationship] = useState(person.relationship);
  const save = useFamilyMutation(
    (body: object) => api(`/api/people/${person.id}`, { method: "PATCH", body }),
    "Family links updated",
  );
  const opts = others.map((o) => ({ value: o.id, label: o.name }));
  return (
    <div className="mt-3">
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        {trl("Change family links")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={trl("Family links")}
          description={trl("These also decide who can see this person’s private details.")}
          side="right"
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(
                {
                  relationship,
                  fatherId: fatherId || null,
                  motherId: motherId || null,
                  spouseId: spouseId || null,
                },
                { onSuccess: () => setOpen(false) },
              );
            }}
          >
            <Field label={trl("Relationship to you")}>
              {(p) => (
                <Select
                  {...p}
                  value={relationship}
                  onValueChange={setRelationship}
                  options={RELATIONSHIPS.map(([value, label]) => ({ value, label }))}
                />
              )}
            </Field>
            <Field label={trl("Father")}>
              {(p) => (
                <Select
                  {...p}
                  value={fatherId}
                  onValueChange={setFatherId}
                  options={opts}
                  allowEmpty
                  emptyLabel={trl("Not set")}
                  placeholder={trl("Not set")}
                />
              )}
            </Field>
            <Field label={trl("Mother")}>
              {(p) => (
                <Select
                  {...p}
                  value={motherId}
                  onValueChange={setMotherId}
                  options={opts}
                  allowEmpty
                  emptyLabel={trl("Not set")}
                  placeholder={trl("Not set")}
                />
              )}
            </Field>
            <Field label={trl("Spouse")}>
              {(p) => (
                <Select
                  {...p}
                  value={spouseId}
                  onValueChange={setSpouseId}
                  options={opts}
                  allowEmpty
                  emptyLabel={trl("Not set")}
                  placeholder={trl("Not set")}
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="secondary">{trl("Cancel")}</Button>
              </DialogClose>
              <Button type="submit" variant="primary" loading={save.isPending}>
                {trl("Save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EditPersonForm({
  person,
  details,
  onDone,
}: {
  person: Person;
  details: PersonDetails;
  onDone: () => void;
}) {
  const [v, setV] = useState({
    name: person.name,
    dob: person.dob ?? "",
    bloodGroup: person.bloodGroup,
    pan: details.pan,
    aadhaarLast4: details.aadhaarLast4,
    passportNo: details.passportNo,
    passportExpiry: person.passportExpiry ?? "",
    licenceNo: details.licenceNo,
    licenceExpiry: person.licenceExpiry ?? "",
    phone: details.phone,
    address: details.address,
    notes: details.notes,
  });
  const [other, setOther] = useState(
    Object.entries(details.otherIds)
      .map(([k, val]) => `${k}: ${val}`)
      .join("\n"),
  );
  const [error, setError] = useState<string | undefined>();
  const save = useFamilyMutation(
    (body: object) => api(`/api/people/${person.id}`, { method: "PATCH", body }),
    "Saved",
  );
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setV((s) => ({ ...s, [k]: e.target.value }));

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const otherIds: Record<string, string> = {};
        for (const line of other.split("\n")) {
          const i = line.indexOf(":");
          if (i > 0 && line.slice(0, i).trim()) otherIds[line.slice(0, i).trim()] = line.slice(i + 1).trim();
        }
        setError(undefined);
        save.mutate(
          {
            name: v.name.trim(),
            dob: v.dob || null,
            bloodGroup: v.bloodGroup,
            passportExpiry: v.passportExpiry || null,
            licenceExpiry: v.licenceExpiry || null,
            notes: v.notes,
            details: {
              pan: v.pan,
              aadhaarLast4: v.aadhaarLast4,
              passportNo: v.passportNo,
              licenceNo: v.licenceNo,
              phone: v.phone,
              address: v.address,
              otherIds,
            },
          },
          { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) },
        );
      }}
    >
      <Field label={trl("Name")} required>
        {(p) => <Input {...p} value={v.name} onChange={set("name")} maxLength={80} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trl("Date of birth")}>
          {(p) => <Input {...p} type="date" value={v.dob} onChange={set("dob")} />}
        </Field>
        <Field label={trl("Blood group")}>
          {(p) => <Input {...p} value={v.bloodGroup} onChange={set("bloodGroup")} maxLength={5} />}
        </Field>
      </div>
      <fieldset className="space-y-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">{trl("Private details (encrypted)")}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="PAN" help="Like ABCDE1234F">
            {(p) => (
              <Input
                {...p}
                value={v.pan}
                onChange={(e) => setV((s) => ({ ...s, pan: e.target.value.toUpperCase() }))}
                maxLength={10}
                autoComplete="off"
              />
            )}
          </Field>
          <Field label={trl("Aadhaar, last 4 digits")}>
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                maxLength={4}
                value={v.aadhaarLast4}
                onChange={(e) => setV((s) => ({ ...s, aadhaarLast4: e.target.value.replace(/\D/g, "") }))}
                autoComplete="off"
              />
            )}
          </Field>
          <Field label={trl("Passport number")}>
            {(p) => (
              <Input
                {...p}
                value={v.passportNo}
                onChange={set("passportNo")}
                maxLength={20}
                autoComplete="off"
              />
            )}
          </Field>
          <Field label={trl("Passport expiry")}>
            {(p) => <Input {...p} type="date" value={v.passportExpiry} onChange={set("passportExpiry")} />}
          </Field>
          <Field label={trl("Licence number")}>
            {(p) => (
              <Input
                {...p}
                value={v.licenceNo}
                onChange={set("licenceNo")}
                maxLength={30}
                autoComplete="off"
              />
            )}
          </Field>
          <Field label={trl("Licence expiry")}>
            {(p) => <Input {...p} type="date" value={v.licenceExpiry} onChange={set("licenceExpiry")} />}
          </Field>
          <Field label={trl("Phone")}>
            {(p) => <Input {...p} type="tel" value={v.phone} onChange={set("phone")} maxLength={20} />}
          </Field>
        </div>
        <Field label={trl("Address")}>
          {(p) => <Textarea {...p} rows={2} value={v.address} onChange={set("address")} maxLength={500} />}
        </Field>
        <Field label={trl("Other IDs")} help="One per line, like “Voter ID: ABC1234567”.">
          {(p) => <Textarea {...p} rows={3} value={other} onChange={(e) => setOther(e.target.value)} />}
        </Field>
      </fieldset>
      <Field label={trl("Notes")}>
        {(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} maxLength={2000} />}
      </Field>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Save changes")}
        </Button>
      </div>
    </form>
  );
}
