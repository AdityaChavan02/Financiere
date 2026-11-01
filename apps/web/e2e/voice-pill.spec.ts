import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/**
 * The voice pill. A fake microphone feeds the browser a test tone, so the waveform and the release of the microphone
 * can be checked for real. Run on its own on a fresh database:
 *   pnpm --filter @financer/web exec playwright test voice-pill
 */
test.describe.configure({ mode: "serial" });
// VOICE_WAV: a recording of someone speaking, played to the page as the microphone; without it the fake microphone plays a tone
const WAV = process.env.VOICE_WAV;
test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      ...(WAV ? [`--use-file-for-fake-audio-capture=${WAV}%noloop`] : []),
    ],
  },
});

const pill = (page: Page) => page.getByTestId("voice-pill");
const open = async (page: Page) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Welcome.*Asha/ })).toBeVisible();
  await page.getByTestId("guide-offer").getByRole("button", { name: "Not now" }).click().catch(() => undefined);
};

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith("a household")) return;
  const res = await page.request.post("/api/auth/login", {
    headers: { "X-Financer-CSRF": "1" },
    data: { email: "asha.voice@example.com", password: "a-very-long-passphrase" },
  });
  expect(res.ok()).toBeTruthy();
});

test("a household registers, skips setup and has one account", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel(/Household name/).fill("Voice Home");
  await page.getByLabel(/Your name/).fill("Asha Test");
  await page.getByLabel(/^Email/).fill("asha.voice@example.com");
  await page.getByLabel(/^Password/).fill("a-very-long-passphrase");
  await page.getByRole("button", { name: "Create household" }).click();
  const done = page.getByRole("button", { name: /Open my dashboard/ });
  await page.getByRole("button", { name: "Skip", exact: true }).click({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 10 && !(await done.isVisible()); i++) {
    await page.getByRole("button", { name: "Skip this step" }).click();
    await page.waitForTimeout(150);
  }
  await done.click();
  const made = await page.request.post("/api/accounts", {
    headers: { "X-Financer-CSRF": "1" },
    data: { name: "Cash wallet", kind: "cash", currency: "INR", openingBalanceMinor: "100000", openingDate: "2026-01-01" },
  });
  expect(made.status()).toBe(201);
});

test("the pill is on by default; Ctrl+Space opens it, Esc closes it, Enter sends", async ({ page }) => {
  await open(page);
  const closed = page.getByTestId("voice-pill-closed");
  await expect(closed).toBeVisible();
  await expect(closed).toContainText("Ctrl+Space");
  await page.keyboard.press("Control+Space");
  await expect(pill(page)).toBeVisible();
  await expect(page.getByLabel("What would you like to do?")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pill(page)).toHaveCount(0);
  await expect(closed).toBeVisible();
});

test("the microphone shows a live waveform, says honestly that speech-to-text is not installed, and is released when closed", async ({ page }) => {
  // count the tracks the page stops, to prove the microphone is really let go
  await page.addInitScript(() => {
    (window as unknown as { __stopped: number }).__stopped = 0;
    const stop = MediaStreamTrack.prototype.stop;
    MediaStreamTrack.prototype.stop = function () {
      (window as unknown as { __stopped: number }).__stopped++;
      return stop.call(this);
    };
  });
  await open(page);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await page.keyboard.press("Control+Space");
  await expect(page.getByTestId("voice-wave")).toBeVisible();
  // with a speech model on this computer the pill says it is listening; without one it says speech is not installed
  const installed = (await (await page.request.get("/api/speech/status")).json()).available;
  await expect(page.getByTestId("voice-note")).toContainText(installed ? "Listening" : "not on this computer yet");
  // the waveform really moves: the fake microphone plays a tone, so the canvas is drawn on
  await expect
    .poll(async () => page.getByTestId("voice-wave").evaluate((c: HTMLCanvasElement) => c.getContext("2d")?.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0) ?? false))
    .toBe(true);
  await page.waitForTimeout(500);
  // nothing leaves the computer while listening: not one request of any kind
  // (a recogniser on this computer may be asked to hear a phrase, through the app's own address and nowhere else)
  const origin = new URL(page.url()).origin;
  const elsewhere = requests.filter((u) => !u.startsWith(origin));
  expect(elsewhere, "requests made while the microphone was on").toEqual([]);
  await page.getByRole("button", { name: "Close" }).click();
  expect(await page.evaluate(() => (window as unknown as { __stopped: number }).__stopped)).toBeGreaterThan(0);
});

test("speaking: the words appear while speaking, the phrase sends itself at the pause, and money still waits for Accept", async ({ page }) => {
  const status = (await (await page.request.get("/api/speech/status")).json()) as { available: boolean };
  test.skip(!status.available || !WAV, "needs the speech model (SPEECH_MODELS_DIR) and a recording (VOICE_WAV)");
  await open(page);
  const heard: { kind: string; text: string }[] = [];
  page.on("response", async (r) => {
    const m = /\/api\/speech\/stream\/[^/]+\/(chunk|end)$/.exec(new URL(r.url()).pathname);
    if (m) heard.push({ kind: m[1] as string, text: ((await r.json().catch(() => ({}))) as { text?: string }).text ?? "" });
  });
  const count = async () => (await (await page.request.get("/api/transactions?limit=200")).json()).transactions.length as number;
  const before = await count();
  await page.keyboard.press("Control+Space");
  // no Enter pressed: the finished phrase goes to Warren and a card appears
  const card = page.getByTestId("voice-proposal");
  await expect(card).toContainText("−₹450.00", { timeout: 40_000 });
  // (the box empties once the phrase is sent)
  await expect(page.getByLabel("What would you like to do?")).toHaveValue("");
  // words were shown before the phrase ended: a reading while it was still being spoken already had words in it
  const chunks = heard.filter((h) => h.kind === "chunk" && h.text !== "");
  expect(chunks.length, "readings with words before the end").toBeGreaterThan(0);
  expect(heard.at(-1)?.kind).toBe("end");
  // nothing was changed by speaking; only Accept does that
  expect(await count()).toBe(before);
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card).toContainText("Done");
  expect(await count()).toBe(before + 1);
});

test("with automatic sending off, the words wait for Enter", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("financiere.voice.autosend", "0"));
  const status = (await (await page.request.get("/api/speech/status")).json()) as { available: boolean };
  test.skip(!status.available || !WAV, "needs the speech model (SPEECH_MODELS_DIR) and a recording (VOICE_WAV)");
  await open(page);
  const calls: string[] = [];
  page.on("request", (r) => calls.push(`${r.method()} ${new URL(r.url()).pathname}`));
  const count = async () => (await (await page.request.get("/api/transactions?limit=200")).json()).transactions.length as number;
  const before = await count();
  await page.keyboard.press("Control+Space");
  // the recording says "add four hundred and fifty rupees for coffee" and starts the moment the microphone opens, so a very short first word can be missed
  await expect(page.getByLabel("What would you like to do?")).toHaveValue(/(450|four hundred and fifty) rupees (for|per) coffee/i, { timeout: 30_000 });
  await expect(page.getByTestId("voice-note")).toContainText("Check the words");
  // only this computer was asked, and only to hear; the request to Warren has not been made
  // (the voice log is the page's own record on this computer, not a request to anyone)
  expect(calls.filter((c) => c.startsWith("POST") && !c.includes("/api/diagnostics/")).every((c) => c.startsWith("POST /api/speech/stream"))).toBe(true);
  expect(calls.every((c) => !c.includes("/api/agent/"))).toBe(true);
  expect(await count()).toBe(before);
  // the person checks the words, presses Enter, and gets a card to accept
  await page.getByLabel("What would you like to do?").press("Enter");
  const card = page.getByTestId("voice-proposal");
  await expect(card).toContainText("−₹450.00");
  expect(await count()).toBe(before);
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card).toContainText("Done");
  expect(await count()).toBe(before + 1);
});

test("a blocked microphone is explained, and typing still works", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
  });
  await open(page);
  await page.keyboard.press("Control+Space");
  await expect(page.getByTestId("voice-note")).toContainText("blocked");
  await page.getByLabel("What would you like to do?").fill("how much is left to spend");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("voice-reply")).toBeVisible();
});

test("with no microphone at all the pill still works by typing", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
  });
  await open(page);
  await page.keyboard.press("Control+Space");
  await expect(page.getByTestId("voice-note")).toContainText("no microphone");
  await page.getByLabel("What would you like to do?").fill("what is my net worth");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("voice-reply")).toContainText(/net worth/i);
});

test("a request that changes money shows a card; nothing happens until Accept, and Skip changes nothing", async ({ page }) => {
  await open(page);
  const count = async () => (await (await page.request.get("/api/transactions?limit=200")).json()).transactions.length as number;
  const before = await count();
  await page.keyboard.press("Control+Space");
  await page.getByLabel("What would you like to do?").fill("Add 450 for coffee");
  await page.keyboard.press("Enter");
  const card = page.getByTestId("voice-proposal");
  await expect(card).toBeVisible();
  await expect(card).toContainText("changes your money");
  await expect(card).toContainText("−₹450.00");
  await expect(card).not.toContainText(/[0-9a-f]{8}-[0-9a-f]{4}/); // no internal ids on the card
  expect(await count()).toBe(before);

  const scan = await new AxeBuilder({ page }).include('[data-testid="voice-pill"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.nodes[0]?.any[0]?.message ?? ""}`)).toEqual([]);

  await card.getByRole("button", { name: "Not now" }).click();
  await expect(card).toContainText("Not done");
  expect(await count()).toBe(before);

  // again, and this time accept it
  await page.getByLabel("What would you like to do?").fill("Add 450 for coffee");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("voice-proposal").last()).toBeVisible();
  await page.getByTestId("voice-proposal").last().getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("voice-proposal").last()).toContainText("Done");
  expect(await count()).toBe(before + 1);
});

test("a card is read out as a question unless Speak replies is off, and the text is still on screen", async ({ page }) => {
  // the speech service is optional, so it is stood in for: what matters is the text the page asks to have spoken
  const spoken: string[] = [];
  // this one is about the natural voice (the server's), so it is chosen; this computer's own voice would speak in the browser
  await page.addInitScript(() => localStorage.setItem("financiere.voice.replyEngine", "natural"));
  await page.route("**/api/speech/speak", async (route) => {
    spoken.push((route.request().postDataJSON() as { text: string }).text);
    await route.fulfill({ status: 204 });
  });
  await open(page);
  const ask = async () => {
    await page.getByLabel("What would you like to do?").fill("Add 450 for coffee");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("voice-proposal")).toBeVisible();
  };
  await page.keyboard.press("Control+Space");

  // on by default: the reply and then the card's own question are read out; the card is still on screen
  await ask();
  // the reply is spoken a sentence at a time, so it arrives as several requests; together they are the reply and then the card's question
  await expect.poll(() => spoken.join(" ")).toMatch(/Record 450 rupees spent at Coffee\. Accept\?$/i);
  const heardCount = spoken.length;
  await expect(page.getByTestId("voice-proposal")).toContainText("-₹450.00".replace("-", "\u2212"));
  await page.getByTestId("voice-proposal").getByRole("button", { name: "Not now" }).click();

  // off: nothing is spoken, the card is there
  await page.evaluate(() => localStorage.setItem("financiere.voice.speakReplies", "0"));
  await ask();
  await page.waitForTimeout(500);
  expect(spoken.length).toBe(heardCount);
  await page.getByTestId("voice-proposal").getByRole("button", { name: "Not now" }).click();
});

test("it can be switched off in Settings, stays off after a reload, and can be switched on again", async ({ page }) => {
  await page.goto("/settings#shortcuts");
  await page.getByRole("button", { name: /Shortcuts/ }).first().click().catch(() => undefined);
  const sw = page.getByRole("switch", { name: "Show the voice pill" });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(page.getByTestId("voice-pill-closed")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("switch", { name: "Show the voice pill" })).not.toBeChecked();
  await expect(page.getByTestId("voice-pill-closed")).toHaveCount(0);
  await page.keyboard.press("Control+Space");
  await expect(pill(page)).toHaveCount(0);
  await page.getByRole("switch", { name: "Show the voice pill" }).click();
  await expect(page.getByTestId("voice-pill-closed")).toBeVisible();
});

test("the key can be changed, because Ctrl+Space can clash with the Windows language switch", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("financer.shortcuts.v1", JSON.stringify({ voice: "Alt+V" })));
  await open(page);
  await expect(page.getByTestId("voice-pill-closed")).toContainText("Alt+V");
  await page.keyboard.press("Control+Space");
  await expect(pill(page)).toHaveCount(0);
  await page.keyboard.press("Alt+v");
  await expect(pill(page)).toBeVisible();
});
