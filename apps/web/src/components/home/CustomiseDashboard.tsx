import { ArrowDown, ArrowUp, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/menu";
import {
  type DashboardLayout,
  WIDGETS,
  type WidgetDef,
  type WidgetGroup,
  type WidgetSize,
  widgetSize,
} from "@/lib/dashboard-layout";

import { trl } from "@/lib/i18n";
const SIZES: { value: WidgetSize; label: string }[] = [
  { value: "s", label: "Small" },
  { value: "m", label: "Medium" },
  { value: "l", label: "Wide" },
];

const GROUPS: { id: WidgetGroup; title: string; blurb: string }[] = [
  { id: "charts", title: "Charts", blurb: "Pictures of how money moves." },
  { id: "numbers", title: "Numbers and lists", blurb: "Key figures, insights, bills and activity." },
];

/** Pick what the dashboard shows, how wide each piece is, and the order. Changes apply and save as you go. */
export function CustomiseDashboard({
  open,
  onOpenChange,
  layout,
  onChange,
  onReset,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  layout: DashboardLayout;
  onChange: (l: DashboardLayout) => void;
  onReset: () => void;
}) {
  const hidden = new Set(layout.hidden);
  const byId = new Map(WIDGETS.map((w) => [w.id, w]));

  function toggle(id: string, on: boolean) {
    const next = new Set(hidden);
    if (on) next.delete(id);
    else next.add(id);
    onChange({ ...layout, hidden: [...next] });
  }
  function setSize(id: string, size: WidgetSize) {
    onChange({ ...layout, sizes: { ...layout.sizes, [id]: size } });
  }
  /** Swap with the previous or next widget of the same group, so the order inside a group is what you see. */
  function move(id: string, group: WidgetGroup, dir: -1 | 1) {
    const inGroup = layout.order.filter((x) => byId.get(x)?.group === group);
    const at = inGroup.indexOf(id);
    const other = inGroup[at + dir];
    if (other === undefined) return;
    const order = [...layout.order];
    const a = order.indexOf(id);
    const b = order.indexOf(other);
    [order[a], order[b]] = [order[b] as string, order[a] as string];
    onChange({ ...layout, order });
  }

  const row = (w: WidgetDef, index: number, count: number) => {
    const on = !hidden.has(w.id);
    return (
      <li key={w.id} className="flex flex-wrap items-center gap-3 py-3" data-widget-option={w.id}>
        <Switch checked={on} onCheckedChange={(v) => toggle(w.id, v)} aria-label={`Show ${w.title}`} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{w.title}</span>
          <span className="block text-xs text-muted-foreground">{w.description}</span>
        </span>
        <span className="flex items-center gap-1">
          <label className="sr-only" htmlFor={`size-${w.id}`}>
            Width of {w.title}
          </label>
          <select
            id={`size-${w.id}`}
            value={widgetSize(layout, w.id)}
            disabled={!on}
            onChange={(e) => setSize(w.id, e.target.value as WidgetSize)}
            className="min-h-9 rounded-md border border-input bg-card px-2 text-sm disabled:opacity-50"
          >
            {SIZES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            disabled={index === 0}
            aria-label={`Move ${w.title} up`}
            onClick={() => move(w.id, w.group, -1)}
          >
            <ArrowUp />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            disabled={index === count - 1}
            aria-label={`Move ${w.title} down`}
            onClick={() => move(w.id, w.group, 1)}
          >
            <ArrowDown />
          </Button>
        </span>
      </li>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={trl("Customise your dashboard")}
        description={trl("Choose what to show, how wide it is and the order. It is saved for you and follows you to every device.")}
        side="right"
        className="sm:max-w-xl"
      >
        <div className="space-y-6">
          {GROUPS.map((g) => {
            const ids = layout.order.filter((id) => byId.get(id)?.group === g.id);
            return (
              <section key={g.id} aria-label={g.title}>
                <h3 className="text-sm font-semibold">{g.title}</h3>
                <p className="text-xs text-muted-foreground">{g.blurb}</p>
                <ul className="mt-1 divide-y divide-border">
                  {ids.map((id, i) => {
                    const w = byId.get(id);
                    return w ? row(w, i, ids.length) : null;
                  })}
                </ul>
              </section>
            );
          })}
          <div className="flex justify-between gap-2 border-t border-border pt-4">
            <Button variant="ghost" onClick={onReset}>
              <RotateCcw aria-hidden="true" /> Back to the default
            </Button>
            <Button variant="primary" onClick={() => onOpenChange(false)}>
              {trl("Done")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
