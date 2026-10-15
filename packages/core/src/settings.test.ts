import { describe, expect, it } from "vitest";
import { localeFor, resolveSettings, SETTINGS_DEFAULTS, SettingsPatchSchema } from "./settings.js";

describe("household settings", () => {
  it("has a default for everything, so nothing depends on a stored row", () => {
    expect(resolveSettings(undefined)).toEqual(SETTINGS_DEFAULTS);
    expect(resolveSettings({})).toEqual(SETTINGS_DEFAULTS);
    expect(SETTINGS_DEFAULTS.fiscalYearStartMonth).toBe(4);
    expect(SETTINGS_DEFAULTS.fxLookbackDays).toBe(30);
  });

  it("applies valid overrides and ignores invalid ones", () => {
    const s = resolveSettings({
      fxLookbackDays: 7,
      insightRisePct: 5,
      fiscalYearStartMonth: 13,
      timezone: "Not/AZone",
    });
    expect(s.fxLookbackDays).toBe(7);
    expect(s.insightRisePct).toBe(SETTINGS_DEFAULTS.insightRisePct); // below its minimum
    expect(s.fiscalYearStartMonth).toBe(4); // out of range
    expect(s.timezone).toBe(SETTINGS_DEFAULTS.timezone); // not a time zone
  });

  it("derives a locale from the currency unless one is chosen", () => {
    expect(localeFor("INR")).toBe("en-IN");
    expect(localeFor("USD")).toBe("en-US");
    expect(localeFor("XXX")).toBe("en-US");
    expect(localeFor("INR", "en-GB")).toBe("en-GB");
    expect(localeFor("INR", "")).toBe("en-IN");
  });

  it("accepts a partial patch and rejects unknown keys", () => {
    expect(SettingsPatchSchema.parse({ planBasisMonths: 6 })).toEqual({ planBasisMonths: 6 });
    expect(() => SettingsPatchSchema.parse({ nonsense: 1 })).toThrow();
    expect(() => SettingsPatchSchema.parse({ fiscalYearStartMonth: 0 })).toThrow();
  });
});
