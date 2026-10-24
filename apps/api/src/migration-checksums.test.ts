import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checksumStillValid, LEGACY_CHECKSUMS } from "./migration-checksums.js";

const dir = fileURLToPath(new URL("../migrations/", import.meta.url));
const sum = (file: string) =>
  createHash("sha256")
    .update(readFileSync(dir + file, "utf8"))
    .digest("hex");

describe("reworded migration comments", () => {
  for (const [file, original] of Object.entries(LEGACY_CHECKSUMS)) {
    it(`${file}: an install that recorded the original text still starts, the file itself differs`, () => {
      expect(sum(file)).not.toBe(original);
      expect(checksumStillValid(file, original, sum(file))).toBe(true);
    });
  }

  it("any other change to an applied migration is still refused", () => {
    expect(checksumStillValid("004_import_map.sql", "0".repeat(64), sum("004_import_map.sql"))).toBe(false);
    expect(
      checksumStillValid("013_other.sql", Object.values(LEGACY_CHECKSUMS)[0] as string, "f".repeat(64)),
    ).toBe(false);
  });
});
