import { describe, expect, it, vi } from "vitest";
import { applyTheme, contrast, ensureContrast, paletteVars, THEMES, themeById } from "./themes";

describe("themes", () => {
  it("ships the default and the open palettes with unique ids", () => {
    expect(THEMES.length).toBeGreaterThanOrEqual(13);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(THEMES[0]?.id).toBe("financer");
  });

  for (const theme of THEMES) {
    for (const mode of ["light", "dark"] as const) {
      it(`${theme.name} (${mode}) is readable: body, muted and button text meet WCAG AA`, () => {
        const p = ensureContrast(theme[mode]);
        expect(contrast(p.foreground, p.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.cardForeground, p.card)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.mutedForeground, p.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.mutedForeground, p.card)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.mutedForeground, p.muted)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.primaryForeground, p.primary)).toBeGreaterThanOrEqual(4.5);
        const vars = paletteVars(theme[mode], mode === "dark");
        for (const k of ["--background", "--primary", "--brand", "--success", "--danger", "--chart-8"])
          expect(vars[k]).toBeTruthy();
        // brand-coloured text sits on the card and on the soft wash (the active menu item, badges)
        const text = vars["--primary-text"] as string;
        expect(contrast(text, vars["--card"] as string)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(text, vars["--primary-soft"] as string)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("the authored default needs no nudging", () => {
    for (const mode of ["light", "dark"] as const) {
      const raw = THEMES[0]?.[mode];
      expect(raw && ensureContrast(raw)).toEqual(raw);
    }
  });
});

describe("applying a theme to the page", () => {
  it("writes the palette onto <html>, and the default theme clears it again", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    const nord = themeById("nord");
    applyTheme(nord, false);
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("nord");
    expect(root.style.getPropertyValue("--background")).toBe(paletteVars(nord.light, false)["--background"]);
    expect(localStorage.getItem("financer.theme.id")).toBe("nord");

    applyTheme(nord, true);
    expect(root.style.getPropertyValue("--background")).toBe(paletteVars(nord.dark, true)["--background"]);

    applyTheme(themeById("financer"), false);
    expect(root.dataset.theme).toBe("financer");
    expect(root.style.getPropertyValue("--background")).toBe("");
    expect(localStorage.getItem("financer.theme.vars")).toBeNull();
  });
});
