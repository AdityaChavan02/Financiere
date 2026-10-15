import { describe, expect, it } from "vitest";
import { contrast, ensureContrast, paletteVars, THEMES } from "./themes";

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
