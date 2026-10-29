import { describe, expect, it } from "vitest";
import { logMelFeatures } from "../src/asr/features.js";
import fixture from "./fixtures/indic-features.json" with { type: "json" };

/** The same formula tools/asr/make_features_fixture.py feeds the model's own front-end. */
function signal(n: number): Float32Array {
  const x = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const v =
      0.3 * Math.sin((2 * Math.PI * 220 * t) / 16000) +
      0.2 * Math.sin((2 * Math.PI * 1375 * t) / 16000) * (1 + 0.5 * Math.sin((2 * Math.PI * 3 * t) / 16000)) +
      0.05 * Math.sin((2 * Math.PI * 3900 * t) / 16000 + 0.7);
    x[t] = v;
  }
  return x;
}

describe("the speech model's audio front-end in TypeScript", () => {
  for (const [len, want] of Object.entries(fixture as unknown as Record<string, { frames: number; shape: number[]; values: number[] }>)) {
    it(`matches the model's own front-end on ${len} samples`, () => {
      const f = logMelFeatures(signal(Number(len)));
      expect(f).not.toBeNull();
      expect(f?.frames).toBe(want.frames);
      expect(want.shape).toEqual([80, want.frames]);
      let maxErr = 0;
      let sumErr = 0;
      for (let i = 0; i < want.values.length; i++) {
        const e = Math.abs((f?.data[i] as number) - (want.values[i] as number));
        maxErr = Math.max(maxErr, e);
        sumErr += e;
      }
      // normalised features are of order 1: float32 arithmetic in two different FFTs agrees to about 1e-3 at worst
      expect(maxErr, `largest difference ${maxErr}`).toBeLessThan(5e-3);
      expect(sumErr / want.values.length).toBeLessThan(5e-4);
    });
  }

  it("refuses a phrase too short to frame, and handles silence without dividing by zero", () => {
    expect(logMelFeatures(new Float32Array(100))).toBeNull();
    const f = logMelFeatures(new Float32Array(8000));
    expect(f).not.toBeNull();
    expect(Array.from(f?.data ?? []).every(Number.isFinite)).toBe(true);
  });
});
