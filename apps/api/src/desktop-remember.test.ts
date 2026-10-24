import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { openToken, sealToken } from "./desktop-remember.js";

describe("the sealed token file", () => {
  const key = randomBytes(32);

  it("opens back to the same token, and every seal is different", () => {
    const a = sealToken(key, "token-abc");
    expect(openToken(key, a)).toBe("token-abc");
    expect(sealToken(key, "token-abc").equals(a)).toBe(false);
  });

  it("does not contain the token in the clear", () => {
    expect(sealToken(key, "token-abc-visible").includes(Buffer.from("token-abc-visible"))).toBe(false);
  });

  it("refuses a wrong key", () => {
    expect(openToken(randomBytes(32), sealToken(key, "t"))).toBeNull();
  });

  it("refuses a changed byte anywhere in the file", () => {
    const sealed = sealToken(key, "token-abc");
    for (let i = 0; i < sealed.length; i++) {
      const bad = Buffer.from(sealed);
      bad[i] = (bad[i] as number) ^ 1;
      expect(openToken(key, bad), `byte ${i}`).toBeNull();
    }
  });

  it("refuses a truncated, empty or wrong-version file", () => {
    const sealed = sealToken(key, "token-abc");
    expect(openToken(key, sealed.subarray(0, sealed.length - 1))).toBeNull();
    expect(openToken(key, Buffer.alloc(0))).toBeNull();
    const v2 = Buffer.from(sealed);
    v2[0] = 2;
    expect(openToken(key, v2)).toBeNull();
  });
});
