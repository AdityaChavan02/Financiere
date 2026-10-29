import { Check } from "lucide-react";
import { useTheme } from "@/lib/theme";
import { THEMES } from "@/lib/themes";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
/**
 * Colour themes. Each card previews the theme in the mode you are using now; picking one re-colours the whole
 * product immediately. Every theme is contrast-checked, so a choice here can never make text hard to read.
 */
export function ThemePicker() {
  const { themeId, setThemeId, resolved } = useTheme();
  const dark = resolved === "dark";
  return (
    <div role="radiogroup" aria-label={trl("Colour theme")} className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {THEMES.map((t) => {
        const p = dark ? t.dark : t.light;
        const on = t.id === themeId;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setThemeId(t.id)}
            data-theme-option={t.id}
            className={cn(
              "group flex cursor-pointer flex-col gap-2 rounded-lg border-2 p-2 text-left transition-colors",
              on ? "border-primary" : "border-border hover:border-foreground/40",
            )}
          >
            <span
              aria-hidden="true"
              className="flex h-14 w-full items-stretch overflow-hidden rounded-md border"
              style={{ background: p.background, borderColor: p.border }}
            >
              <span className="w-1/4" style={{ background: p.card, borderRight: `1px solid ${p.border}` }} />
              <span className="flex flex-1 flex-col justify-center gap-1.5 px-2">
                <span
                  className="h-1.5 w-3/4 rounded-full"
                  style={{ background: p.foreground, opacity: 0.8 }}
                />
                <span
                  className="h-1.5 w-1/2 rounded-full"
                  style={{ background: p.mutedForeground, opacity: 0.6 }}
                />
                <span className="flex gap-1">
                  <span className="size-2.5 rounded-full" style={{ background: p.primary }} />
                  <span className="size-2.5 rounded-full" style={{ background: p.ring }} />
                  <span className="size-2.5 rounded-full" style={{ background: p.chart?.[1] ?? p.accent }} />
                </span>
              </span>
            </span>
            <span className="flex items-start justify-between gap-2 px-0.5">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{t.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{t.blurb}</span>
              </span>
              {on ? (
                <Check className="mt-0.5 size-4 shrink-0 text-primary-text" aria-label={trl("Selected")} />
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
