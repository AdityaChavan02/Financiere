import { describe, expect, it } from "vitest";
import { createVad, describeInput, isMoneyAction, looksComplete, microphoneProblem, rmsLevel } from "./voice";

describe("how loud the microphone is", () => {
  it("is zero for silence and an empty block, and rises with the signal", () => {
    expect(rmsLevel([])).toBe(0);
    expect(rmsLevel(new Float32Array(512))).toBe(0);
    const quiet = rmsLevel(new Float32Array(512).fill(0.01));
    const speech = rmsLevel(new Float32Array(512).fill(0.1));
    expect(speech).toBeGreaterThan(quiet);
    expect(rmsLevel(new Float32Array(512).fill(1))).toBeLessThanOrEqual(1);
  });
});

describe("the voice activity detector", () => {
  const run = (levels: number[], step = 50, vad = createVad()) =>
    levels.map((l, i) => vad.push(l, i * step));

  it("says silence for a silent room and never ends a phrase that was never spoken", () => {
    expect(new Set(run(new Array(100).fill(0.01)))).toEqual(new Set(["silence"]));
  });
  it("ignores a click shorter than the minimum, then hears real speech", () => {
    const r = run([0.5, 0, 0, 0.5, 0.5, 0.5, 0.5]);
    expect(r[0]).toBe("silence");
    expect(r.at(-1)).toBe("speech");
  });
  it("ends the phrase once, after a pause, and is ready for the next one", () => {
    const vad = createVad({ endSilenceMs: 500 });
    const speak = Array(10).fill(0.5);
    const pause = Array(14).fill(0.01);
    const r = run([...speak, ...pause, ...speak, ...pause], 50, vad);
    expect(r.filter((x) => x === "ended")).toHaveLength(2);
  });
  it("keeps a short pause inside a phrase", () => {
    const r = run([...Array(10).fill(0.5), ...Array(5).fill(0.01), ...Array(10).fill(0.5)], 50, createVad({ endSilenceMs: 900 }));
    expect(r).not.toContain("ended");
  });
});

describe("microphone problems are explained in words", () => {
  it("covers blocked, missing, busy and anything else", () => {
    expect(microphoneProblem({ name: "NotAllowedError" })).toMatch(/blocked/);
    expect(microphoneProblem({ name: "NotFoundError" })).toMatch(/No microphone/);
    expect(microphoneProblem({ name: "NotReadableError" })).toMatch(/in use/);
    expect(microphoneProblem(new Error("x"))).toMatch(/could not be started/);
    expect(microphoneProblem(null)).toMatch(/type/);
  });
});

describe("a prepared action is described for a person", () => {
  it("shows money in rupees, drops internal ids, and keeps text short", () => {
    const lines = describeInput({
      accountId: "9f1c0a8e-1111-2222-3333-444455556666",
      amountMinor: "-45000",
      postedOn: "2026-10-29",
      payee: "Coffee",
      memo: "x".repeat(500),
    });
    expect(lines.map((l) => l.label)).toEqual(["Amount", "Date", "Payee", "Note"]);
    expect(lines[0]?.value).toBe("−₹450.00");
    expect(lines[3]?.value.length).toBe(200);
    expect(lines.some((l) => l.value.includes("9f1c0a8e"))).toBe(false);
  });
  it("shows an amount that is not a whole number as it came, never invented", () => {
    expect(describeInput({ amountMinor: "abc" })[0]?.value).toBe("abc");
  });
  it("skips objects and empty values", () => {
    expect(describeInput({ tags: ["a"], note: "", nothing: null, n: 3 })).toEqual([{ label: "N", value: "3" }]);
  });
});

describe("which actions count as money actions", () => {
  it("includes everything that changes the ledger and leaves out help", () => {
    expect(isMoneyAction("transaction.create")).toBe(true);
    expect(isMoneyAction("transfer.confirm")).toBe(true);
    expect(isMoneyAction("budget.set")).toBe(true);
    expect(isMoneyAction("feedback.submit")).toBe(false);
  });
});

describe("ending a phrase sooner when the words already read as a whole sentence", () => {
  const feed = (vad: ReturnType<typeof createVad>, complete: boolean) => {
    for (let t = 0; t < 600; t += 50) vad.push(0.5, t); // someone speaking
    vad.hint(complete);
    let ended: number | null = null;
    for (let t = 600; t <= 1500 && ended === null; t += 50) if (vad.push(0.01, t) === "ended") ended = t - 600;
    return ended; // how long the pause lasted when the phrase ended
  };

  it("recognises a finished sentence by its punctuation, and not a fragment", () => {
    expect(looksComplete("Add 450 rupees for coffee.")).toBe(true);
    expect(looksComplete("How much is left to spend this month?")).toBe(true);
    expect(looksComplete("Add 450 rupees")).toBe(false);
    expect(looksComplete("Add.")).toBe(false);
    expect(looksComplete("")).toBe(false);
  });

  it("waits only 450 ms after a finished sentence", () => {
    expect(feed(createVad(), true)).toBe(450);
  });

  it("still waits the full 900 ms when the words so far are unfinished, so a pause to think does not cut someone off", () => {
    expect(feed(createVad(), false)).toBe(900);
  });

  it("forgets the hint once the phrase is over", () => {
    const vad = createVad();
    expect(feed(vad, true)).toBe(450);
    expect(feed(vad, false)).toBe(900);
  });
});

describe("which language a phrase is heard in", () => {
  const { languageToHear } = { languageToHear: (c: string, s: string, a?: readonly string[]) => (a?.includes(c === "auto" ? s : c) ? (c === "auto" ? s : c) : "en") };
  it("follows the screen unless the person chose another, and falls back to English for what this install cannot hear", async () => {
    const real = await import("./voice");
    for (const [chosen, screen, avail, want] of [
      ["auto", "hi", ["en", "hi", "mr"], "hi"],
      ["mr", "hi", ["en", "hi", "mr"], "mr"],
      ["auto", "ta", ["en", "hi"], "en"],
      ["kok", "hi", ["en", "hi"], "en"],
      ["auto", "hi", undefined, "en"],
    ] as const)
      expect(real.languageToHear(chosen, screen, avail), `${chosen}/${screen}`).toBe(want);
    expect(languageToHear("auto", "en", ["en"])).toBe("en");
  });
});
