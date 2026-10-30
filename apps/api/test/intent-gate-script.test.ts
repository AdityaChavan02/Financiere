import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script in tools/ with no declaration file; its functions are tested directly
import { checkHead, labelsFromSource } from "../../../tools/intent/gate.mjs";

const ROOT = join(__dirname, "..", "..", "..");
const head = JSON.parse(readFileSync(join(ROOT, "apps", "api", "src", "agent", "intent-head.json"), "utf8")) as {
  classes: string[];
  bar: number;
  W: number[][];
  b: number[];
};
const engineSource = readFileSync(join(ROOT, "apps", "api", "src", "agent", "intent-model.ts"), "utf8");
const labels: string[] = labelsFromSource(engineSource);

describe("the intent gate script (A5)", () => {
  it("reads the labels the engine shows, one per intent", () => {
    expect(labels.length).toBe(85);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain("go_holdings");
  });

  it("passes on the shipped head, which matches the engine's labels", () => {
    expect(checkHead(head, labels)).toEqual([]);
  });

  it("fails when a label has no class in the head (a planted regression)", () => {
    const planted = { ...head, classes: head.classes.filter((c) => c !== "dark_mode") };
    const problems = checkHead(planted, labels);
    expect(problems.join(" ")).toMatch(/no class for: .*dark_mode/);
  });

  it("fails when the head has a class the engine cannot label (a planted regression)", () => {
    const planted = { ...head, classes: [...head.classes, "made_up_intent"], W: [...head.W, head.W[0] as number[]], b: [...head.b, 0] };
    expect(checkHead(planted, labels).join(" ")).toMatch(/no label in the engine: made_up_intent/);
  });

  it("fails when a bar is missing or out of range", () => {
    expect(checkHead({ ...head, bar: 1.5 }, labels).join(" ")).toMatch(/bar is 1.5/);
    expect(checkHead({ ...head, bar: undefined as unknown as number }, labels).join(" ")).toMatch(/bar is undefined/);
  });

  it("fails when the weights do not have one row per class", () => {
    expect(checkHead({ ...head, W: head.W.slice(1) }, labels).join(" ")).toMatch(/one row per class/);
  });

  it("fails when a class is listed twice", () => {
    const planted = { ...head, classes: [...head.classes, head.classes[0] as string], W: [...head.W, head.W[0] as number[]], b: [...head.b, 0] };
    expect(checkHead(planted, labels).join(" ")).toMatch(/lists a class twice/);
  });
});
