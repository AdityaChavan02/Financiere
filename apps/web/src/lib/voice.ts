/**
 * The voice pill's pure parts: whether it is on, how loud the microphone is, when a spoken phrase has ended, and how a
 * prepared action is described to the person before they approve it. No screen code and no audio device here, so every
 * rule can be tested on its own. Nothing in this file touches the network.
 */

import { exponentOf } from "@financer/core";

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
export function languageToHear(
  chosen: string,
  screen: string,
  available: readonly string[] | undefined,
): string {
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
export function createVad(
  opts: { threshold?: number; minSpeechMs?: number; endSilenceMs?: number; earlyEndSilenceMs?: number } = {},
): Vad {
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
  if (name === "NotReadableError")
    return "The microphone is in use by another program. Close it, or type instead.";
  return "The microphone could not be started. You can type here instead.";
}

/** An amount shown in its currency from its minor-unit text (rupees, yen, dinars: each with its own decimal places), or null when the text is not a whole number. */
const money = (minor: string, currency: string): string | null => {
  if (!/^-?\d+$/.test(minor)) return null;
  const exp = exponentOf(currency);
  const abs = Math.abs(Number(minor)) / 10 ** exp;
  const text = new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: exp,
    maximumFractionDigits: exp,
  }).format(abs);
  return `${minor.startsWith("-") ? "−" : ""}${text}`;
};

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
export function describeInput(input: Record<string, unknown>, currency = "INR"): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (HIDDEN.has(k) || v === null || v === undefined || v === "") continue;
    const text =
      typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null;
    if (text === null) continue;
    const shown = /Minor$/.test(k) ? (money(text, currency) ?? text) : text;
    out.push({
      label: LABEL[k] ?? k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()),
      value: shown.slice(0, 200),
    });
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

/** Typed questions are answered aloud too unless the person turns it off; a spoken question is always answered aloud. Kept on this device. */
export function speakReplies(): boolean {
  try {
    return localStorage.getItem(SPEAK_REPLIES_KEY) !== "0";
  } catch {
    return true;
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

/** Fired when a reply starts or stops being read aloud; the page root carries data-speaking while it plays. */
export const SPEAKING_EVENT = "financiere:speaking";
function speakingNow(on: boolean): void {
  document.documentElement.dataset.speaking = on ? "1" : "0";
  window.dispatchEvent(new Event(SPEAKING_EVENT));
}

/** Stops a reply that is being read aloud. */
export function stopSpeaking(): void {
  speakSession++;
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  playing?.pause();
  if (playing || document.documentElement.dataset.speaking === "1") speakingNow(false);
  playing = null;
}

const ENGINE_KEY = "financiere.voice.replyEngine";

/** Which voice reads replies: the one this computer already has (instant), or the natural voice the app downloads (slower). */
export type ReplyEngine = "system" | "natural";

export function replyEngine(): ReplyEngine {
  try {
    return localStorage.getItem(ENGINE_KEY) === "natural" ? "natural" : "system";
  } catch {
    return "system";
  }
}

export function setReplyEngine(engine: ReplyEngine): void {
  try {
    localStorage.setItem(ENGINE_KEY, engine);
  } catch {
    /* it holds for this session only */
  }
  window.dispatchEvent(new Event(VOICE_SETTINGS_EVENT));
}

/**
 * A voice that is on this computer for the language, or null. Only voices that run locally are used: some browsers also list
 * "online" voices that send the text to a company's servers, and those are never picked.
 */
export async function systemVoice(lang: "en" | "hi"): Promise<SpeechSynthesisVoice | null> {
  if (typeof speechSynthesis === "undefined") return null;
  let list = speechSynthesis.getVoices();
  if (list.length === 0) {
    // the list fills in a moment after the page opens
    await new Promise<void>((done) => {
      const t = setTimeout(done, 800);
      speechSynthesis.addEventListener(
        "voiceschanged",
        () => {
          clearTimeout(t);
          done();
        },
        { once: true },
      );
    });
    list = speechSynthesis.getVoices();
  }
  const local = list.filter((v) => v.localService && v.lang.toLowerCase().startsWith(lang));
  return [...local].sort((a, b) => voiceScore(b) - voiceScore(a))[0] ?? null;
}

/**
 * Which of this computer's own voices sounds best: the newer neural ones first, then the ones known to be softer; the old
 * "Desktop" voices (David, Mark) last. Voices that send text to a server are never in the list this is applied to.
 */
export function voiceScore(v: { name: string; lang: string; default?: boolean }): number {
  let score = 0;
  if (/natural|neural/i.test(v.name)) score += 100;
  if (/aria|jenny|sonia|libby|neerja|swara|heera|zira|hazel|susan|catherine/i.test(v.name)) score += 20;
  if (/david|mark|james|george|ravi/i.test(v.name)) score -= 5;
  if (v.lang.toLowerCase() === "en-in") score += 4;
  if (v.default) score += 1;
  return score;
}

/** Speaks with this computer's own voice, one sentence after the other, and resolves when done or stopped. */
async function speakWithSystem(
  text: string,
  lang: "en" | "hi",
  voice: SpeechSynthesisVoice,
  session: number,
): Promise<void> {
  for (const part of splitForSpeech(text)) {
    if (session !== speakSession) return;
    await new Promise<void>((done) => {
      const u = new SpeechSynthesisUtterance(part);
      u.voice = voice;
      u.lang = voice.lang || (lang === "hi" ? "hi-IN" : "en-IN");
      // a little slower and softer than the default, which is what makes a computer voice sound hurried
      u.rate = 0.93;
      u.pitch = 0.98;
      u.onstart = () => speakingNow(true);
      u.onend = () => done();
      u.onerror = () => done();
      speechSynthesis.speak(u);
    });
  }
  if (session === speakSession) speakingNow(false);
}

let speakSession = 0;
let lastSpoken = "";

/** What was last read aloud, so words picked up by the microphone that are Warren's own voice coming back can be told apart. */
export const lastSpokenText = (): string => lastSpoken;

/** True when what the microphone heard is (nearly) what Warren itself was saying: its own voice coming back, not a person. */
export function isEcho(heard: string, spoken: string): boolean {
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const h = words(heard);
  const s = new Set(words(spoken));
  if (h.length < 3 || s.size === 0) return false;
  return h.filter((w) => s.has(w)).length / h.length >= 0.8;
}

/** A reply cut into pieces to speak one after the other: the first is made and heard while the rest are still being made. */
export function splitForSpeech(text: string): string[] {
  const sentences = text.split(/(?<=[.!?।])\s+/).filter((t) => t.trim() !== "");
  const parts: string[] = [];
  for (const sentence of sentences) {
    const last = parts[parts.length - 1];
    // a very short sentence rides with the one before it; no more than six pieces, so one reply is never six slow requests
    if (last !== undefined && (sentence.length < 25 || last.length < 25 || parts.length >= 6))
      parts[parts.length - 1] = `${last} ${sentence}`;
    else parts.push(sentence);
  }
  return parts.length ? parts : [text];
}

/**
 * Reads a reply aloud with the voice on this computer (POST /api/speech/speak). The text is sent to this computer's own
 * server only, and the server leaves out any sentence with masked or account numbers. The reply is spoken a sentence at a
 * time, the next one being made while the last is heard, so speech starts after the first sentence and not after all of
 * them. Nothing is played if the server has nothing to say (it answers 204) or the voice is not installed (it answers 503).
 */
export async function speakReply(text: string, lang: "en" | "hi"): Promise<void> {
  stopSpeaking();
  lastSpoken = text;
  const session = ++speakSession;
  if (replyEngine() === "system") {
    const own = await systemVoice(lang);
    if (session !== speakSession) return;
    // this computer's own voice answers at once; without one for the language the natural voice is tried
    if (own) return speakWithSystem(text, lang, own, session);
  }
  const voice = replyVoice(lang);
  const make = async (part: string): Promise<Blob | null | "stop"> => {
    const res = await fetch("/api/speech/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "audio/wav", "X-Financer-CSRF": "1" },
      credentials: "same-origin",
      body: JSON.stringify({ text: part, lang, ...(voice ? { voice } : {}) }),
    });
    // 204: nothing in this piece may be spoken (masked numbers), the next may be; any other failure (no voice installed) ends it
    if (res.status === 204) return null;
    return res.ok ? await res.blob() : "stop";
  };
  const parts = splitForSpeech(text);
  let next = make(parts[0] as string);
  for (let i = 0; i < parts.length; i++) {
    const blob = await next.catch(() => "stop" as const);
    if (session !== speakSession) return; // stopped, or a newer reply took over
    if (i + 1 < parts.length) next = make(parts[i + 1] as string);
    if (blob === "stop") return;
    if (!blob) continue;
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    playing = audio;
    speakingNow(true);
    await new Promise<void>((done) => {
      audio.onended = () => done();
      audio.onerror = () => done();
      audio.play().catch(() => done());
    });
    URL.revokeObjectURL(url);
    if (session !== speakSession) return;
  }
  if (session === speakSession) {
    playing = null;
    speakingNow(false);
  }
}

/**
 * The part of a reply worth reading aloud: the first two sentences (about 280 characters at most), or for a list the line that
 * introduces it. The whole reply stays on screen; reading a list or a long answer out loud is what made it feel like it would
 * never stop.
 */
export function briefForSpeech(text: string): string {
  // a question Warren asks to fill in a detail: the question only; the examples are on the screen
  const t = text.trim().replace(/\s*For example:.*$/is, "");
  if (!t) return "";
  const lines = t
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.some((l) => /^[•*-]\s/.test(l))) {
    const head = lines.find((l) => !/^[•*-]\s/.test(l));
    return head
      ? `${head.replace(/[:\uFF1A]\s*$/, ".")} The details are on the screen.`
      : "The details are on the screen.";
  }
  const sentences = lines.join(" ").split(/(?<=[.!?\u0964])\s+/);
  let out = "";
  for (const sentence of sentences) {
    const next = out ? `${out} ${sentence}` : sentence;
    if (out && next.length > 280) break;
    out = next;
    if (out.split(/(?<=[.!?\u0964])\s+/).length >= 2) break;
  }
  return out.length > 320 ? `${out.slice(0, 300).replace(/\s+\S*$/, "")}.` : out;
}

/** What a spoken "stop" is: these words alone stop Warren and are not sent as a question. */
export const STOP_PHRASE =
  /^(?:ok(?:ay)?[, ]+)?(?:stop(?: it| that| talking| speaking)?|cancel(?: that)?|quiet|be quiet|never ?mind|that'?s enough|enough|pause|shut up|ruko|bas|चुप|रुको|बस)\.?$/i;
