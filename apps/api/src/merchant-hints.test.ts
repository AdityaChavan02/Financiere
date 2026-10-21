import { describe, expect, it } from "vitest";
import { merchantFingerprint, normalizeMerchant } from "./merchant-hints.js";

describe("user-approved merchant hints", () => {
  it("normalizes common UPI reference and handle noise without retaining it", () => {
    expect(normalizeMerchant("UPI/123456789012/Swiggy@ybl")).toBe("upi swiggy");
  });

  it("uses a keyed, stable fingerprint and refuses empty descriptions", () => {
    expect(merchantFingerprint("UPI/123456789012/Swiggy@ybl", "secret")).toBe(
      merchantFingerprint("upi swiggy", "secret"),
    );
    expect(merchantFingerprint("Swiggy", "secret")).not.toBe(merchantFingerprint("Zomato", "secret"));
    expect(merchantFingerprint("--", "secret")).toBeNull();
  });
});
