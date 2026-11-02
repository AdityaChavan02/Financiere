import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  briefForSpeech,
  describeInput,
  isEcho,
  voiceScore,
  STOP_PHRASE,
  replyVoice,
  replyVoiceLanguage,
  setReplyVoice,
  setSpeakReplies,
  speakReplies,
  replyEngine,
  setReplyEngine,
  speakReply,
  splitForSpeech,
  stopSpeaking,
} from "./voice";

describe("Speak replies is on until the person turns it off", () => {
  // this test runtime's own localStorage is not usable, so the store is an in-memory stand-in with the same methods
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is on on a new device", () => {
    expect(speakReplies()).toBe(true);
  });

  it("stays on or off as the person last chose, on this device", () => {
    setSpeakReplies(true);
    expect(speakReplies()).toBe(true);
    setSpeakReplies(false);
    expect(speakReplies()).toBe(false);
  });
});

describe("the reply voice is chosen per language", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("takes the language from the voice name, and keeps the default when none was picked", () => {
    expect(replyVoice("en")).toBeNull();
    setReplyVoice("hf_alpha");
    expect(replyVoice("hi")).toBe("hf_alpha");
    expect(replyVoice("en")).toBeNull();
    setReplyVoice("am_michael");
    expect(replyVoice("en")).toBe("am_michael");
    expect(replyVoice("hi")).toBe("hf_alpha");
  });
});

describe("which voice reads a reply", () => {
  it("uses the Hindi or English voice for those screens and none for the rest", () => {
    expect(replyVoiceLanguage("hi")).toBe("hi");
    expect(replyVoiceLanguage("en")).toBe("en");
    expect(replyVoiceLanguage("mr")).toBeNull();
  });
});

describe("speakReply", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    stopSpeaking();
  });

  it("sends the reply to this computer's own server with the CSRF header, and plays nothing when there is nothing to say", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn(() => "blob:unused");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));

    await speakReply("Card ••1234", "en");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/speech/speak");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect((init.headers as Record<string, string>)["X-Financer-CSRF"]).toBe("1");
    expect(JSON.parse(init.body as string)).toEqual({ text: "Card ••1234", lang: "en" });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("plays nothing and does not fail when the voice is not installed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503 })),
    );
    await expect(speakReply("Hello", "en")).resolves.toBeUndefined();
  });
});

describe("a reply is spoken a sentence at a time", () => {
  it("keeps a short reply whole, joins very short sentences to the one before, and never makes more than six pieces", () => {
    expect(splitForSpeech("Card ••1234")).toEqual(["Card ••1234"]);
    expect(
      splitForSpeech(
        "You have 4,000 rupees left to spend this month. Good. Bills due this week come to 1,200 rupees.",
      ),
    ).toEqual([
      "You have 4,000 rupees left to spend this month. Good.",
      "Bills due this week come to 1,200 rupees.",
    ]);
    const long = Array.from(
      { length: 12 },
      (_, i) => `This is sentence number ${i + 1} of a long reply that goes on.`,
    ).join(" ");
    const parts = splitForSpeech(long);
    expect(parts.length).toBeLessThanOrEqual(6);
    expect(parts.join(" ")).toBe(long);
  });
});

describe("which voice reads replies", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  it("is this computer's own voice until the natural one is chosen", () => {
    expect(replyEngine()).toBe("system");
    setReplyEngine("natural");
    expect(replyEngine()).toBe("natural");
    setReplyEngine("system");
    expect(replyEngine()).toBe("system");
  });
});

describe("what is worth reading aloud, and what stops it", () => {
  it("reads the first two sentences, and only the introduction of a list", () => {
    expect(briefForSpeech("This month you spent ₹2,649.00 across 3 transactions.")).toBe("This month you spent ₹2,649.00 across 3 transactions.");
    const long = "First sentence here. Second sentence here. Third sentence that should not be read. Fourth one too.";
    expect(briefForSpeech(long)).toBe("First sentence here. Second sentence here.");
    const list = ["Your 5 biggest last month:", "• 25/10/2026 · House rent · ₹25,000.00", "• 10/10/2026 · Big Bazaar · ₹3,200.00"].join("\n");
    expect(briefForSpeech(list)).toBe("Your 5 biggest last month. The details are on the screen.");
    expect(briefForSpeech("")).toBe("");
    expect(briefForSpeech("x".repeat(500)).length).toBeLessThanOrEqual(320);
  });

  it("takes a spoken stop for a stop, and nothing else", () => {
    for (const s of ["stop", "Stop.", "stop it", "cancel", "never mind", "that's enough", "okay stop", "ruko"]) expect(STOP_PHRASE.test(s), s).toBe(true);
    for (const s of ["stop paying rent", "how much did I spend", "add 450 for coffee", "cancel my subscription to netflix"]) expect(STOP_PHRASE.test(s), s).toBe(false);
  });

  it("speaks a question that asks for a detail without the list of examples", () => {
    expect(briefForSpeech("Which category is the budget for? For example: Cash withdrawal, Education, Entertainment, Fees & charges.")).toBe("Which category is the budget for?");
  });

  it("tells Warren's own voice coming back from a person", () => {
    const said = "Your net worth is nine lakh seventy six thousand rupees, less nothing you owe.";
    expect(isEcho("Your net worth is nine lakh seventy six thousand", said)).toBe(true);
    expect(isEcho("how many accounts do I have", said)).toBe(false);
    expect(isEcho("stop", said)).toBe(false);
  });

  it("prefers the softer and newer voices on the computer", () => {
    const v = (name: string, lang = "en-US") => ({ name, lang });
    expect(voiceScore(v("Microsoft Zira Desktop"))).toBeGreaterThan(voiceScore(v("Microsoft David Desktop")));
    expect(voiceScore(v("Microsoft Aria (Natural) - English"))).toBeGreaterThan(voiceScore(v("Microsoft Zira Desktop")));
  });

  it("shows a confirm card's amount in the household's currency, with its own decimal places", () => {
    expect(describeInput({ amountMinor: "-4500000" }, "INR")).toEqual([{ label: "Amount", value: "−₹45,000.00" }]);
    expect(describeInput({ amountMinor: "-500000" }, "JPY")[0]?.value).toMatch(/^−¥\s?500,000$|^−JP¥\s?500,000$|^−￥\s?500,000$/);
    expect(describeInput({ amountMinor: "-12345" }, "OMR")[0]?.value).toMatch(/12\.345/);
  });
});
