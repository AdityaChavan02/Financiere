import { describe, expect, it } from "vitest";
import { floatToPcm16 } from "./voice";

describe("samples sent to the recogniser", () => {
  it("become 16-bit little-endian, clipped to the range", () => {
    const v = new DataView(floatToPcm16(new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2])));
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => v.getInt16(i * 2, true))).toEqual([0, 16384, -16384, 32767, -32768, 32767, -32768]);
  });
  it("is empty for no samples", () => {
    expect(floatToPcm16(new Float32Array(0)).byteLength).toBe(0);
  });
});
