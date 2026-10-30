import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { check, coverage, screenStrings } from "../../../tools/i18n-extract.mjs";

const WEB_SRC = join(__dirname, "..", "..", "web", "src");

describe("screen strings are registered for translation (F1)", () => {
  it("finds every string passed to trl() or t() on the screens, and none is missing from the registry", () => {
    const found = screenStrings(WEB_SRC);
    const registry = JSON.parse(require("node:fs").readFileSync(join(WEB_SRC, "lib", "i18n-source.json"), "utf8")) as string[];
    expect(found.size).toBeGreaterThan(1000);
    expect(check(found, registry).unregistered).toEqual([]);
  });

  it("reports a string added to a screen without being registered (a planted case)", () => {
    const dir = mkdtempSync(join(tmpdir(), "i18n-"));
    mkdirSync(join(dir, "components"));
    writeFileSync(join(dir, "components", "New.tsx"), 'export const x = () => <p>{trl("A brand new label")}{t("Escaped \\"quote\\" here")}</p>;\n');
    const found = screenStrings(dir);
    const r = check(found, ["Escaped \"quote\" here"]);
    expect(r.unregistered).toEqual(["A brand new label"]);
  });

  it("counts translations per language against the registry", () => {
    const dir = mkdtempSync(join(tmpdir(), "cat-"));
    writeFileSync(join(dir, "hi.json"), JSON.stringify({ Bills: "बिल", Home: "" }));
    expect(coverage(["Bills", "Home", "Other"], dir)).toEqual({ hi: { translated: 1, of: 3 } });
  });
});
