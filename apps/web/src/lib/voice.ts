/**
 * The voice pill's pure parts: whether it is on, how loud the microphone is, when a spoken phrase has ended, and how a
 * prepared action is described to the person before they approve it. No screen code and no audio device here, so every
 * rule can be tested on its own. Nothing in this file touches the network.
 */

const ENABLED_KEY = "financiere.voice.enabled";
export const VOICE_SETTINGS_EVENT = "financiere:voice-settings-changed";

/** The pill is on unless the person switches it off. */
export function voiceEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setVoiceEnabled(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? "1" : "0");
  } catch {
    /* it holds for this session only */
  }
  window.dispatchEvent(new Event(VOICE_SETTINGS_EVENT));
}

const SPEECH_LANGUAGE_KEY = "financiere.voice.language";

/** The language the person speaks to the app in: "auto" follows the screen language. Kept on this device. */
export function speechLanguage(): string {
  try {
    return localStorage.getItem(SPEECH_LANGUAGE_KEY) || "auto";
  } catch {
    return "auto";
  }
}

export function setSpeechLanguage(code: string): void {
  try {
    localStorage.setItem(SPEECH_LANGUAGE_KEY, code);
  } catch {
    /* it holds for this session only */
  }
  window.dispatchEvent(new Event(VOICE_SETTINGS_EVENT));
}

/** Which language a phrase is heard in: the person's choice, or the screen's, if this install can hear it; English otherwise. */
export function languageToHear(chosen: string, screen: string, available: readonly string[] | undefined): string {
  const want = chosen === "auto" ? screen : chosen;
  return available?.includes(want) ? want : "en";
}

/** Loudness of a block of samples (-1..1), as 0..1. The pill draws this, and the VAD listens to it. */
export function rmsLevel(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] as number;
    sum += v * v;
  }
  // a quiet room is about 0.01, speech 0.05 to 0.3; a mild curve so the bars move visibly for ordinary speech
  return Math.min(1, Math.sqrt(sum / samples.length) * 3);
}

export interface Vad {
  /** Feed one level reading with its time in ms. Returns "speech" while someone talks, "ended" once, after a pause. */
  push(level: number, nowMs: number): "silence" | "speech" | "ended";
  /** Say whether the words heard so far already read as a finished sentence: a pause then ends the phrase sooner. */
  hint(complete: boolean): void;
  reset(): void;
}

/** The words so far end like a finished sentence (the recogniser punctuates), and are more than one word. */
export function looksComplete(text: string): boolean {
  const t = text.trim();
  return /[.?!\u0964]$/.test(t) && t.split(/\s+/).length >= 2;
}

/**
 * A simple voice-activity detector on the loudness alone: speech starts when the level passes the threshold and has
 * lasted long enough to be speech and not a click; the phrase ends after a quiet pause. It never ends a phrase before
 * speech was heard, so a silent microphone does not send an empty phrase.
 */
export function createVad(opts: { threshold?: number; minSpeechMs?: number; endSilenceMs?: number; earlyEndSilenceMs?: number } = {}): Vad {
  const threshold = opts.threshold ?? 0.12;
  const minSpeech = opts.minSpeechMs ?? 150;
  const endSilence = opts.endSilenceMs ?? 900;
  // when the words so far already read as a whole sentence a shorter pause is enough; otherwise the longer wait protects
  // someone who stops to think in the middle of a request
  const earlyEnd = opts.earlyEndSilenceMs ?? 450;
  let complete = false;
  let speechSince: number | null = null;
  let heardSpeech = false;
  let quietSince: number | null = null;
  return {
    push(level, now) {
      if (level >= threshold) {
        quietSince = null;
        speechSince ??= now;
        if (now - speechSince >= minSpeech) heardSpeech = true;
        return heardSpeech ? "speech" : "silence";
      }
      speechSince = null;
      if (!heardSpeech) return "silence";
      quietSince ??= now;
      if (now - quietSince >= (complete ? earlyEnd : endSilence)) {
        heardSpeech = false;
        quietSince = null;
        complete = false;
        return "ended";
      }
      return "speech";
    },
    hint(c) {
      complete = c;
    },
    reset() {
      speechSince = null;
      heardSpeech = false;
      quietSince = null;
      complete = false;
    },
  };
}

/** The kinds of problem getting the microphone can have, said plainly. */
export function microphoneProblem(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "The microphone is blocked. Allow it for Financiere in your system or browser settings, or type instead.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No microphone was found. You can type here instead.";
  if (name === "NotReadableError") return "The microphone is in use by another program. Close it, or type instead.";
  return "The microphone could not be started. You can type here instead.";
}

/** An amount shown in rupees from its minor-unit text, or null when the text is not a whole number. */
const rupees = (minor: string): string | null =>
  /^-?\d+$/.test(minor)
    ? `${minor.startsWith("-") ? "−" : ""}₹${(Math.abs(Number(minor)) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : null;

const HIDDEN = new Set(["id", "accountId", "categoryId", "runId", "householdId", "userId", "via"]);
const LABEL: Record<string, string> = {
  amountMinor: "Amount",
  postedOn: "Date",
  payee: "Payee",
  memo: "Note",
  name: "Name",
  kind: "Kind",
  message: "Message",
  month: "Month",
};

/** The fields of a prepared action as lines a person can read, with money in rupees and no internal ids. */
export function describeInput(input: Record<string, unknown>): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (HIDDEN.has(k) || v === null || v === undefined || v === "") continue;
    const text = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null;
    if (text === null) continue;
    const shown = /Minor$/.test(k) ? (rupees(text) ?? text) : text;
    out.push({ label: LABEL[k] ?? k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()), value: shown.slice(0, 200) });
  }
  return out;
}

/** True when running the action moves or changes money: these always wait for a tap on a card. */
export const isMoneyAction = (action: string): boolean =>
  /^(transaction|transfer|account|pot|goal|holding|budget|recurring|pending|policy|property|sinking_fund|business|invoice|receipt)\./.test(
    action,
  );

/** Samples in -1..1 as 16-bit little-endian bytes, the form the recogniser takes. Values outside the range are clipped. */
export function floatToPcm16(samples: Float32Array): ArrayBuffer {
  const out = new DataView(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] as number));
    out.setInt16(i * 2, v < 0 ? Math.round(v * 32768) : Math.round(v * 32767), true);
  }
  return out.buffer;
}

const AUTOSEND_KEY = "financiere.voice.autosend";

/** A spoken phrase is sent to Warren as soon as the person stops speaking, unless they turned that off. Typing always waits for Enter. */
export function voiceAutoSend(): boolean {
  try {
    return localStorage.getItem(AUTOSEND_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setVoiceAutoSend(on: boolean): void {
  try {
    localStorage.setItem(AUTOSEND_KEY, on ? "1" : "0");
  } catch {
    /* it holds for this session only */
  }
  window.dispatchEvent(new Event(VOICE_SETTINGS_EVENT));
}

const SPEAK_REPLIES_KEY = "financiere.voice.speakReplies";

/** Replies are read aloud only when the person turns it on. Off by default. Kept on this device. */
export function speakReplies(): boolean {
  try {
    return localStorage.getItem(SPEAK_REPLIES_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSpeakReplies(on: boolean): void {
  try {
    localStorage.setItem(SPEAK_REPLIES_KEY, on ? "1" : "0");
  } catch {
    /* it holds for this session only */
  }
  window.dispatchEvent(new Event(VOICE_SETTINGS_EVENT));
}

/** The voice for a screen language: Hindi and English have voices now; other screens' replies are not read aloud yet. */
export function replyVoiceLanguage(screen: string): "en" | "hi" | null {
  return screen === "hi" || screen === "en" ? screen : null;
}

const REPLY_VOICE_KEY = "financiere.voice.replyVoice.";

/** The voice the person picked for a language, or null for the default. Kept on this device. */
export function replyVoice(lang: "en" | "hi"): string | null {
  try {
    return localStorage.getItem(REPLY_VOICE_KEY + lang);
  } catch {
    return null;
  }
}

/** Picks a voice; its language follows from its name (hf_alpha is Hindi, af_heart is English). */
export function setReplyVoice(voice: string): void {
  const lang = voice.startsWith("h") ? "hi" : "en";
  try {
    localStorage.setItem(REPLY_VOICE_KEY + lang, voice);
  } catch {
    /* it holds for this session only */
  }
  window.dispatchEvent(new Event(VOICE_SETTINGS_EVENT));
}

let playing: HTMLAudioElement | null = null;

/** Stops a reply that is being read aloud. */
export function stopSpeaking(): void {
  playing?.pause();
  playing = null;
}

/**
 * Reads a reply aloud with the voice on this computer (POST /api/speech/speak). The text is sent to this computer's own
 * server only, and the server leaves out any sentence with masked or account numbers. Nothing is played if the server has
 * nothing to say (it answers 204) or the voice is not installed (it answers 503).
 */
export async function speakReply(text: string, lang: "en" | "hi"): Promise<void> {
  stopSpeaking();
  const voice = replyVoice(lang);
  const res = await fetch("/api/speech/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "audio/wav", "X-Financer-CSRF": "1" },
    credentials: "same-origin",
    body: JSON.stringify({ text, lang, ...(voice ? { voice } : {}) }),
  });
  if (!res.ok || res.status === 204) return;
  const url = URL.createObjectURL(await res.blob());
  const audio = new Audio(url);
  playing = audio;
  audio.onended = () => {
    URL.revokeObjectURL(url);
    if (playing === audio) playing = null;
  };
  await audio.play().catch(() => undefined);
}
