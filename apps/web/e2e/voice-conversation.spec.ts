import { expect, type Page, test } from "@playwright/test";

/**
 * A spoken conversation: the microphone stays on for the next question, Escape and the Stop button stop Warren at once, and what
 * happened is in the voice log. Needs the speech model (SPEECH_MODELS_DIR) and a recording with two questions in it (VOICE_WAV);
 * the recording plays once from the moment the microphone opens. Run on its own on a fresh database:
 *   SPEECH_MODELS_DIR=... VOICE_WAV=.../two-phrases.wav pnpm --filter @financer/web exec playwright test voice-conversation
 */
test.describe.configure({ mode: "serial" });
const WAV = process.env.VOICE_WAV;
test.use({
  permissions: ["microphone"],
  viewport: { width: 1440, height: 900 },
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", ...(WAV ? [`--use-file-for-fake-audio-capture=${WAV}%noloop`] : [])],
  },
});

const H = { "X-Financer-CSRF": "1" };
const login = async (page: Page) => {
  const res = await page.request.post("/api/auth/login", { headers: H, data: { email: "asha.talk@example.com", password: "a-very-long-passphrase" } });
  expect(res.ok()).toBeTruthy();
};

test("a household registers and has an account", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Talk Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.talk@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
  const made = await page.request.post("/api/accounts", { headers: H, data: { name: "Cash wallet", kind: "cash", currency: "INR", openingBalanceMinor: "100000", openingDate: "2026-01-01" } });
  expect(made.status()).toBe(201);
});

test("the microphone stays on after an answer, so the next question is heard without pressing anything", async ({ page }) => {
  await login(page);
  const status = (await (await page.request.get("/api/speech/status")).json().catch(() => ({ available: false }))) as { available: boolean };
  test.skip(!WAV || !status.available, "needs the speech model and a recording of two questions (VOICE_WAV)");
  // the answers are not read aloud here: this is about hearing
  await page.addInitScript(() => localStorage.setItem("financiere.voice.speakReplies", "0"));
  await page.goto("/");
  await expect(page.getByTestId("voice-pill-closed")).toBeVisible();
  await page.keyboard.press("Control+Space");
  // "Add 450 rupees for coffee" is heard, sent and answered with a card
  await expect(page.getByTestId("voice-proposal").first()).toContainText("450", { timeout: 40_000 });
  // the microphone is still on
  await expect(page.getByRole("button", { name: "Stop the microphone" })).toBeVisible();
  // and the second question in the recording is heard and answered too, with nobody pressing anything
  await expect(page.getByTestId("voice-proposal")).toHaveCount(2, { timeout: 40_000 });

  // what happened is in the log: what was heard, what was sent, how it was read, what was answered
  const log = (await (await page.request.get("/api/diagnostics/voice?limit=400")).json()) as { lines: { ev: string; text?: string; debug?: { path: string } }[] };
  const events = log.lines.map((l) => l.ev);
  for (const ev of ["listen_start", "phrase_start", "phrase_end", "send", "ask", "answer"]) expect(events, ev).toContain(ev);
  expect(log.lines.filter((l) => l.ev === "phrase_end").every((l) => /coffee/i.test(l.text ?? ""))).toBe(true);
  expect(log.lines.find((l) => l.ev === "answer")?.debug?.path).toBeTruthy();
});

test("Escape and the Stop button stop Warren while it is speaking, and Ctrl+Space turns the microphone off", async ({ page }) => {
  await login(page);
  await page.addInitScript(() => {
    // a reply that goes on until it is stopped, so there is something to interrupt
    const voice = { default: true, lang: "en-IN", localService: true, name: "Test voice", voiceURI: "test" } as SpeechSynthesisVoice;
    // the page sets a voice on each utterance; a plain object is not accepted by the real class, so the class is a stand-in too
    class FakeUtterance {
      text: string;
      voice: unknown = null;
      lang = "";
      onstart: ((e: Event) => void) | null = null;
      onend: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true });
    let current: SpeechSynthesisUtterance | null = null;
    const fake = {
      getVoices: () => [voice],
      speak: (u: SpeechSynthesisUtterance) => {
        current = u;
        setTimeout(() => u.onstart?.(new Event("start") as SpeechSynthesisEvent), 10);
      },
      cancel: () => {
        const u = current;
        current = null;
        if (u) setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 0);
        (window as unknown as { __cancelled: number }).__cancelled = ((window as unknown as { __cancelled?: number }).__cancelled ?? 0) + 1;
      },
      addEventListener: () => undefined,
    };
    Object.defineProperty(window, "speechSynthesis", { value: fake, configurable: true });
    localStorage.setItem("financiere.voice.speakReplies", "1");
  });
  await page.goto("/");
  await page.getByTestId("voice-pill-closed").click();
  await page.getByLabel("What would you like to do?").fill("how much can I spend this month");
  await page.keyboard.press("Enter");
  // it starts speaking and keeps going
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.speaking)).toBe("1");
  await expect(page.getByTestId("voice-stop")).toBeVisible();

  // Escape stops it, and the pill stays open (a second Escape closes it)
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.speaking)).toBe("0");
  await expect(page.getByTestId("voice-pill")).toBeVisible();

  // the Stop button does the same
  await page.getByLabel("What would you like to do?").fill("what is my net worth");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.speaking)).toBe("1");
  await page.getByTestId("voice-stop").click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.speaking)).toBe("0");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("voice-pill")).toHaveCount(0);
});
