import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Play, Plus, Trash2, Workflow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/form";
import { Switch } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { trl } from "@/lib/i18n";
import { errorMessage, useMe } from "@/lib/queries";
import { type ActionSchema, missingRequired, RecipeStepFields } from "@/components/RecipeStepFields";

interface Recipe {
  id: string;
  name: string;
  steps: { action: string; input: Record<string, unknown> }[];
  schedule: { kind: "manual" } | { kind: "monthly"; day: number };
  trust: boolean;
  lastRunAt: string | null;
}
interface Pending {
  runId: string;
  action: string;
  description: string;
  input: Record<string, unknown>;
}
interface ActionInfo {
  name: string;
  description: string;
  riskClass: string;
  inputSchema?: ActionSchema;
}
interface DraftStep {
  action: string;
  input: Record<string, unknown>;
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const when = (r: Recipe) => (r.schedule.kind === "monthly" ? `Every month, on the ${ordinal(r.schedule.day)}` : "Run by hand");

/**
 * Recipes: saved steps made of the things Warren can do. Running one only prepares each step: a change waits here for your Accept,
 * and nothing is done before it. "Have the cards ready" prepares them on the day, so they are waiting; it still never acts alone.
 */
export function RecipesPanel() {
  const qc = useQueryClient();
  const recipes = useQuery({ queryKey: ["recipes"], queryFn: () => api<{ recipes: Recipe[] }>("/api/recipes") });
  const pending = useQuery({ queryKey: ["actions-pending"], queryFn: () => api<{ pending: Pending[] }>("/api/actions/pending") });
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Recipe | null>(null);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["recipes"] });
    await qc.invalidateQueries({ queryKey: ["actions-pending"] });
  };

  const run = useMutation({
    mutationFn: (id: string) => api<{ results: { status: string; error?: string }[]; waiting: number }>(`/api/recipes/${id}/run`, { method: "POST", body: {} }),
    onSuccess: async (r) => {
      const failed = r.results.find((x) => x.status === "failed");
      if (failed) toast.error(failed.error ? `A step could not be prepared: ${failed.error}` : "A step could not be prepared");
      else toast.success(r.waiting > 0 ? `${r.waiting} ${r.waiting === 1 ? "change is" : "changes are"} waiting for your Accept below` : "Done. Nothing needed your Accept");
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const trust = useMutation({
    mutationFn: (v: { id: string; trust: boolean }) => api(`/api/recipes/${v.id}`, { method: "PATCH", body: { trust: v.trust } }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/recipes/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setDeleting(null);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const decide = useMutation({
    mutationFn: (v: { runId: string; accept: boolean }) => api(`/api/actions/runs/${v.runId}/${v.accept ? "confirm" : "reject"}`, { method: "POST", body: {} }),
    onSuccess: async (_r, v) => {
      toast.success(v.accept ? "Done" : "Skipped. Nothing was changed");
      await refresh();
      await qc.invalidateQueries();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const waiting = pending.data?.pending ?? [];
  return (
    <section aria-labelledby="recipes-title" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="recipes-title" className="text-lg font-semibold">
            {trl("Recipes")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {trl("Steps you do again and again, saved once. Running a recipe only prepares them: every change waits for your Accept.")}
          </p>
        </div>
        <Button variant="secondary" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" /> {trl("New recipe")}
        </Button>
      </div>

      {waiting.length > 0 ? (
        <Card className="mb-4" data-testid="recipe-waiting">
          <CardBody>
            <h3 className="mb-2 text-sm font-medium">{trl("Waiting for your Accept")}</h3>
            <ul className="divide-y divide-border">
              {waiting.map((p) => (
                <li key={p.runId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium">{p.description || p.action}</span>
                    <span className="block truncate text-xs text-muted-foreground">{JSON.stringify(p.input)}</span>
                  </span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="primary" disabled={decide.isPending} onClick={() => decide.mutate({ runId: p.runId, accept: true })}>
                      {trl("Accept")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate({ runId: p.runId, accept: false })}>
                      {trl("Skip")}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      {recipes.isPending ? (
        <Skeleton className="h-24" />
      ) : (recipes.data?.recipes ?? []).length === 0 ? (
        <Card>
          <EmptyState icon={<Workflow />} title={trl("No recipes yet")} description={trl("A recipe is a list of steps, such as setting a budget and then copying it forward. Make one to run it with one tap.")} />
        </Card>
      ) : (
        <ul className="space-y-3">
          {recipes.data?.recipes.map((r) => (
            <li key={r.id}>
              <Card>
                <CardBody className="flex flex-wrap items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 font-medium">
                      {r.name} <Badge>{when(r)}</Badge>
                    </span>
                    <span className="block text-xs text-muted-foreground">{r.steps.map((s) => s.action).join(" → ")}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-3">
                    {r.schedule.kind === "monthly" ? (
                      <label className="flex items-center gap-2 text-sm">
                        <Switch checked={r.trust} onCheckedChange={(v) => trust.mutate({ id: r.id, trust: v })} aria-label={trl("Have the cards ready on the day")} />
                        {trl("Have the cards ready on the day")}
                      </label>
                    ) : null}
                    <Button size="sm" variant="secondary" disabled={run.isPending} onClick={() => run.mutate(r.id)}>
                      <Play aria-hidden="true" /> {trl("Run now")}
                    </Button>
                    <Button size="icon" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}>
                      <Trash2 />
                    </Button>
                  </span>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ""}”?`}
        description={trl("The recipe and its run log are removed. Nothing it already did is undone.")}
        confirmLabel={trl("Delete")}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
      {creating ? <NewRecipe onClose={() => setCreating(false)} onSaved={refresh} /> : null}
    </section>
  );
}

function NewRecipe({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const actions = useQuery({ queryKey: ["actions-list"], queryFn: () => api<{ actions: ActionInfo[] }>("/api/actions") });
  const [name, setName] = useState("");
  const [monthly, setMonthly] = useState(false);
  const [day, setDay] = useState("1");
  const me = useMe();
  const currency = me.data?.household.currency ?? "INR";
  const [steps, setSteps] = useState<DraftStep[]>([]);
  const [error, setError] = useState<string | undefined>();
  const infoOf = (name: string) => actions.data?.actions.find((x) => x.name === name);
  const save = useMutation({
    mutationFn: async () => {
      if (steps.length === 0) throw new Error("Add at least one step.");
      for (const [i, st] of steps.entries()) {
        const missing = missingRequired(infoOf(st.action)?.inputSchema, st.input);
        if (missing.length > 0) throw new Error(`Step ${i + 1} (${st.action}) still needs: ${missing.join(", ")}.`);
      }
      const n = Number(day);
      return api("/api/recipes", {
        method: "POST",
        body: { name, steps, schedule: monthly ? { kind: "monthly", day: n } : { kind: "manual" } },
      });
    },
    onSuccess: async () => {
      await onSaved();
      toast.success("Recipe saved");
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const addStep = (action: string) => setSteps((list) => [...list, { action, input: {} }]);
  const move = (i: number, by: -1 | 1) =>
    setSteps((list) => {
      const j = i + by;
      if (j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j] as DraftStep, next[i] as DraftStep];
      return next;
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={trl("New recipe")} side="right">
        <div className="space-y-4">
          <Field label={trl("Name")}>{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />}</Field>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={monthly} onCheckedChange={setMonthly} aria-label={trl("Every month")} />
            {trl("Every month, on day")}
            <Input aria-label={trl("Day of the month")} className="w-16" inputMode="numeric" value={day} disabled={!monthly} onChange={(e) => setDay(e.target.value)} />
          </label>
          <Field label={trl("Add a step")}>
            {(p) => (
              <Select
                {...p}
                value=""
                onValueChange={addStep}
                placeholder={trl("Choose what to do")}
                options={(actions.data?.actions ?? []).map((a) => ({ value: a.name, label: `${a.name}: ${a.description.slice(0, 60)}` }))}
              />
            )}
          </Field>
          {steps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{trl("No steps yet. Choose what to do above to add the first one.")}</p>
          ) : (
            <ol className="space-y-3">
              {steps.map((st, i) => {
                const info = infoOf(st.action);
                return (
                  <li key={`${st.action}-${i}`} className="space-y-3 rounded-lg border border-border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{trl("Step {n}", { n: i + 1 })}: {st.action}</p>
                        {info ? <p className="text-xs text-muted-foreground">{info.description}</p> : null}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button size="icon" variant="ghost" aria-label={trl("Move step {n} up", { n: i + 1 })} disabled={i === 0} onClick={() => move(i, -1)}>
                          <ArrowUp />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label={trl("Move step {n} down", { n: i + 1 })} disabled={i === steps.length - 1} onClick={() => move(i, 1)}>
                          <ArrowDown />
                        </Button>
                        <Button size="icon" variant="ghost" aria-label={trl("Remove step {n}", { n: i + 1 })} onClick={() => setSteps((l) => l.filter((_, k) => k !== i))}>
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                    <RecipeStepFields
                      schema={info?.inputSchema}
                      value={st.input}
                      currency={currency}
                      onChange={(input) => setSteps((l) => l.map((x, k) => (k === i ? { ...x, input } : x)))}
                    />
                  </li>
                );
              })}
            </ol>
          )}
          <p className="text-xs text-muted-foreground">{trl("Each step has its own details. A step that changes money is never done without your Accept.")}</p>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost">{trl("Cancel")}</Button>
            </DialogClose>
            <Button variant="primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
              {trl("Save recipe")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
