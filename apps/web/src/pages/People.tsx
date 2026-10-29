import { Link2, Plus, ShieldCheck, UserRound, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";
import { useFamilyMutation, useMe, usePeople } from "@/lib/queries";
import type { Person } from "@/lib/types";

import { trl } from "@/lib/i18n";
export const RELATIONSHIPS: [string, string][] = [
  ["self", "Myself"],
  ["spouse", "Spouse"],
  ["partner", "Partner"],
  ["son", "Son"],
  ["daughter", "Daughter"],
  ["father", "Father"],
  ["mother", "Mother"],
  ["brother", "Brother"],
  ["sister", "Sister"],
  ["grandfather", "Grandfather"],
  ["grandmother", "Grandmother"],
  ["grandson", "Grandson"],
  ["granddaughter", "Granddaughter"],
  ["father_in_law", "Father-in-law"],
  ["mother_in_law", "Mother-in-law"],
  ["son_in_law", "Son-in-law"],
  ["daughter_in_law", "Daughter-in-law"],
  ["other", "Other"],
];

export function ageLabel(p: Pick<Person, "dob" | "expectedOn">): string {
  if (!p.dob) return p.expectedOn ? `due ${dateLabel(p.expectedOn)}` : "";
  const dob = new Date(p.dob);
  const now = new Date();
  let years = now.getFullYear() - dob.getFullYear();
  if (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate())) years -= 1;
  if (years >= 1) return `${years} yr${years === 1 ? "" : "s"}`;
  const months = (now.getFullYear() - dob.getFullYear()) * 12 + now.getMonth() - dob.getMonth();
  return `${Math.max(0, months)} mo`;
}

interface Node {
  person: Person;
  children: Node[];
}

/** Children hang under their father if known, otherwise their mother. Roots are people with no known parent. */
function buildTree(people: Person[]): Node[] {
  const byId = new Map(people.map((p) => [p.id, { person: p, children: [] as Node[] }]));
  const roots: Node[] = [];
  for (const n of byId.values()) {
    const parent =
      (n.person.fatherId && byId.get(n.person.fatherId)) ||
      (n.person.motherId && byId.get(n.person.motherId)) ||
      null;
    if (parent && parent !== n) parent.children.push(n);
    else roots.push(n);
  }
  // spouses with no parents of their own appear next to their partner, not as separate roots
  const spouseOfRoot = new Set<string>();
  for (const r of roots) {
    const s = r.person.spouseId;
    if (s && roots.some((x) => x.person.id === s) && !spouseOfRoot.has(r.person.id)) spouseOfRoot.add(s);
  }
  return roots.filter((r) => !spouseOfRoot.has(r.person.id));
}

export function PeoplePage() {
  const people = usePeople();
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const isAdmin = me.data?.user.role === "owner" || me.data?.user.role === "admin";
  const list = people.data ?? [];
  const tree = useMemo(() => buildTree(list.filter((p) => p.active)), [list]);
  const byId = new Map(list.map((p) => [p.id, p]));
  const sync = useFamilyMutation(
    () => api<{ created: number }>("/api/people/sync-logins", { method: "POST", body: {} }),
    "Logins added to the family",
  );

  return (
    <>
      <PageHeader
        title={trl("Family")}
        description={trl("Everyone in your household, their documents and what they own.")}
        actions={
          <>
            {isAdmin ? (
              <Button variant="secondary" onClick={() => sync.mutate(undefined)} loading={sync.isPending}>
                <Link2 aria-hidden="true" /> Add logins as family
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" /> Add person
            </Button>
          </>
        }
      />

      {people.isPending ? (
        <Skeleton className="h-64" />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Users />}
            title={trl("Add your family")}
            description={trl("Add yourself, your spouse, children and parents. Each person gets their own documents and private details, visible only to them and their parents.")}
            action={
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Plus aria-hidden="true" /> Add the first person
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <Card>
            <CardBody className="pt-4">
              <h2 className="sr-only">{trl("Family tree")}</h2>
              <ul className="space-y-1">
                {tree.map((n) => (
                  <TreeNode key={n.person.id} node={n} byId={byId} depth={0} />
                ))}
              </ul>
            </CardBody>
          </Card>
          {list.some((p) => !p.active) ? (
            <p className="mt-4 text-sm text-muted-foreground">
              {list.filter((p) => !p.active).length} archived person(s) are hidden from the tree.
            </p>
          ) : null}
        </>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent title={trl("Add a person")} side="right">
          <AddPersonForm people={list.filter((p) => p.active)} onDone={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function TreeNode({ node, byId, depth }: { node: Node; byId: Map<string, Person>; depth: number }) {
  const p = node.person;
  const spouse = p.spouseId ? byId.get(p.spouseId) : undefined;
  const label = RELATIONSHIPS.find(([v]) => v === p.relationship)?.[1] ?? p.relationship;
  return (
    <li>
      <div className="flex flex-wrap items-center gap-2" style={{ marginLeft: depth * 20 }}>
        <Link
          to={`/people/${p.id}`}
          className="group flex min-h-12 min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 hover:bg-accent"
        >
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-text"
            aria-hidden="true"
          >
            <UserRound className="size-5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{p.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {label}
              {ageLabel(p) ? ` · ${ageLabel(p)}` : ""}
            </span>
          </span>
          {p.hasLogin ? (
            <Badge tone="primary" className="ml-1">
              <ShieldCheck className="size-3" aria-hidden="true" /> Login
            </Badge>
          ) : null}
        </Link>
        {spouse ? (
          <>
            <span className="text-xs text-muted-foreground" aria-hidden="true">
              +
            </span>
            <Link
              to={`/people/${spouse.id}`}
              className="flex min-h-12 items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm hover:bg-accent"
            >
              <span className="sr-only">{trl("Spouse:")} </span>
              {spouse.name}
            </Link>
          </>
        ) : null}
      </div>
      {node.children.length > 0 ? (
        <ul className="mt-1 space-y-1 border-l border-border pl-0" style={{ marginLeft: depth * 20 + 18 }}>
          {node.children.map((c) => (
            <TreeNode key={c.person.id} node={c} byId={byId} depth={0} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function AddPersonForm({ people, onDone }: { people: Person[]; onDone: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [relationship, setRelationship] = useState("other");
  const [dob, setDob] = useState("");
  const [fatherId, setFatherId] = useState("");
  const [motherId, setMotherId] = useState("");
  const [error, setError] = useState<string | undefined>();
  const save = useFamilyMutation(
    (body: object) => api<{ id: string }>("/api/people", { method: "POST", body }),
    "Person added",
  );
  const options = people.map((p) => ({ value: p.id, label: p.name }));

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Enter a name");
        setError(undefined);
        save.mutate(
          {
            name: name.trim(),
            relationship,
            dob: dob || null,
            fatherId: fatherId || null,
            motherId: motherId || null,
          },
          {
            onSuccess: (r) => {
              onDone();
              navigate(`/people/${(r as { id: string }).id}`);
            },
            onError: (err) => setError(err instanceof Error ? err.message : "Could not add"),
          },
        );
      }}
    >
      <Field label={trl("Name")} required error={error}>
        {(p) => (
          <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
        )}
      </Field>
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
      <Field label={trl("Date of birth")} help="Leave empty if unknown.">
        {(p) => <Input {...p} type="date" value={dob} onChange={(e) => setDob(e.target.value)} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trl("Father")}>
          {(p) => (
            <Select
              {...p}
              value={fatherId}
              onValueChange={setFatherId}
              options={options}
              allowEmpty
              emptyLabel={trl("Not in the family")}
              placeholder={trl("Not in the family")}
            />
          )}
        </Field>
        <Field label={trl("Mother")}>
          {(p) => (
            <Select
              {...p}
              value={motherId}
              onValueChange={setMotherId}
              options={options}
              allowEmpty
              emptyLabel={trl("Not in the family")}
              placeholder={trl("Not in the family")}
            />
          )}
        </Field>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <DialogClose asChild>
          <Button variant="secondary">{trl("Cancel")}</Button>
        </DialogClose>
        <Button type="submit" variant="primary" loading={save.isPending}>
          {trl("Add person")}
        </Button>
      </div>
    </form>
  );
}
