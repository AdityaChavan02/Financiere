import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Mic, Plus, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { WarrenTurns } from "@/components/WarrenTurns";
import { api, ApiError } from "@/lib/api";
import { trl, useLanguage } from "@/lib/i18n";
import { getShortcutBindings } from "@/lib/shortcuts";
import { useHouseholdSettings } from "@/lib/queries";
import { setVoiceLogEnabled, vlog } from "@/lib/voice-log";
import { setHeard, stopWarren, useWarren } from "@/lib/warren";
import {
  createVad,
  floatToPcm16,
  isEcho,
  languageToHear,
  lastSpokenText,
  looksComplete,
  microphoneProblem,
  rmsLevel,
  SPEAKING_EVENT,
  speechLanguage,
  STOP_PHRASE,
  stopSpeaking,
  VOICE_SETTINGS_EVENT,
  voiceAutoSend,
  voiceEnabled,
  type Vad,
} from "@/lib/voice";

export const VOICE_TOGGLE_EVENT = "financiere:voice-toggle";

const subscribe = (fn: () => void) => {
  window.addEventListener(VOICE_SETTINGS_EVENT, fn);
  return () => window.removeEventListener(VOICE_SETTINGS_EVENT, fn);
};
const subscribeSpeaking = (fn: () => void) => {
  window.addEventListener(SPEAKING_EVENT, fn);
  return () => window.removeEventListener(SPEAKING_EVENT, fn);
};

const BARS = 15;
/** How many docked pills (the Warren panel, the Help panel) are on screen: while one is, the floating pill leaves the key to it. */
let dockedMounted = 0;

/**
 * The voice pill. One small pill: a microphone, the box the words appear in as they are spoken, a "+" to add a file, and
 * send. Ctrl+Space (or the key chosen in Settings) opens it and starts listening at once; the words show up in the box while
 * you speak and are sent when you pause. Warren's answer is read aloud, and the steps it takes are shown as they happen.
 * Nothing that changes money is done until you accept the card it prepares. The microphone level is drawn on this computer and
 * thrown away; the words are read by a recogniser running on this computer.
 *
 * `floating` sits at the bottom of the page, centred on the main area; `docked` is the same pill inside the Warren panel.
 */
export function VoicePill({ variant = "floating" }: { variant?: "floating" | "docked" }) {
  const enabled = useSyncExternalStore(subscribe, voiceEnabled, () => true);
  const speaking = useSyncExternalStore(
    subscribeSpeaking,
    () => document.documentElement.dataset.speaking === "1",
    () => false,
  );
  const qc = useQueryClient();
  const w = useWarren(qc);
  const location = useLocation();
  const docked = variant === "docked";
  const [open, setOpen] = useState(docked);
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState("");
  const [showReply, setShowReply] = useState(true);
  const vadRef = useRef<Vad | null>(null);
  const wantListen = useRef(false);
  // listening goes on after an answer (a conversation), and rests while Warren works or speaks, so its own voice is not heard as a question
  const conversation = useRef(false);
  const muted = useRef(false);
  const busyRef = useRef(false);
  const openRef = useRef(open);
  const lastHeardAt = useRef(0);
  const householdSettings = useHouseholdSettings();
  setVoiceLogEnabled(householdSettings.data?.settings.voiceDiagnostics !== false);
  busyRef.current = w.busy;
  muted.current = w.busy || speaking;
  openRef.current = open;

  // is a speech model installed? asked up front so Ctrl+Space can start listening at once; looked at again soon when it is not
  const speech = useQuery({
    queryKey: ["speech-status"],
    queryFn: () =>
      api<{ available: boolean; model: string; languages?: string[] }>("/api/speech/status").catch(() => ({
        available: false,
        model: "",
        languages: [] as string[],
      })),
    enabled,
    staleTime: (q) => (q.state.data?.available ? 5 * 60_000 : 5_000),
  });
  const screenLanguage = useLanguage();
  const speakRef = useRef("en");
  const chosen = useSyncExternalStore(subscribe, speechLanguage, () => "auto");
  speakRef.current = languageToHear(chosen, screenLanguage, speech.data?.languages);
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const audio = useRef<{
    stream: MediaStream;
    ctx: AudioContext;
    raf: number;
    node?: ScriptProcessorNode;
    idle?: number;
  } | null>(null);
  const sendRef = useRef<(message: string, spoken: boolean) => void>(() => undefined);

  const stopListening = useCallback(() => {
    const a = audio.current;
    audio.current = null;
    if (a) {
      vlog("listen_stop", {});
      if (a.idle) window.clearInterval(a.idle);
      cancelAnimationFrame(a.raf);
      if (a.node) {
        a.node.onaudioprocess = null;
        a.node.disconnect();
      }
      for (const t of a.stream.getTracks()) t.stop(); // the microphone is released, not just hidden
      void a.ctx.close();
    }
    conversation.current = false;
    setListening(false);
  }, []);

  /** Stops what Warren is doing or saying right now (the microphone stays as it is). */
  const stopAll = useCallback((reason: string) => {
    vlog("stop", {
      reason,
      speaking: document.documentElement.dataset.speaking === "1",
      busy: busyRef.current,
    });
    stopWarren();
    setNote("Stopped.");
  }, []);

  /**
   * One spoken phrase, heard live. It is sent to this computer's recogniser in small pieces while the person is still
   * speaking, and the words so far appear in the box each time; when they pause, the whole phrase is read once more.
   */
  const beginPhrase = useCallback(
    (first: Float32Array[], duringReply: boolean) => {
      const t0 = performance.now();
      let lastShown = "";
      let stopped = false;
      vlog("phrase_start", { lang: speakRef.current, preSamples: first.reduce((n, c) => n + c.length, 0), duringReply });
      const s = {
        pending: [...first],
        ready: api<{ id: string }>(`/api/speech/stream?lang=${speakRef.current}`, { method: "POST" }).then(
          (r) => r.id,
        ),
        chain: Promise.resolve(),
        timer: 0,
      };
      const post = (path: string, body: ArrayBuffer | undefined) =>
        fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", "X-Financer-CSRF": "1" },
          body,
          credentials: "same-origin",
        }).then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          return ((await res.json()) as { text: string }).text;
        });
      const join = (chunks: Float32Array[]) => {
        const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
        let at = 0;
        for (const c of chunks) {
          all.set(c, at);
          at += c.length;
        }
        return all;
      };
      const show = (heard: string) => {
        setText(heard);
        setHeard(heard);
      };
      const push = () => {
        const chunks = s.pending.splice(0);
        if (chunks.length === 0) return;
        const body = floatToPcm16(join(chunks));
        s.chain = s.chain
          .then(async () => {
            const heard = await post(`/api/speech/stream/${await s.ready}/chunk`, body);
            if (heard !== lastShown) {
              lastShown = heard;
              vlog("partial", { text: heard, afterMs: Math.round(performance.now() - t0) });
            }
            // "stop" said while Warren is speaking or working stops it at once, without waiting for the pause
            if (duringReply && !stopped && STOP_PHRASE.test(heard.trim())) {
              stopped = true;
              setText("");
              stopAll("voice");
              return;
            }
            show(heard);
            // a pause after words that already read as a finished sentence ends the phrase sooner
            vadRef.current?.hint(looksComplete(heard));
          })
          .catch(() => undefined);
      };
      s.timer = window.setInterval(push, 150);
      return {
        add: (c: Float32Array) => s.pending.push(c),
        finish: () => {
          window.clearInterval(s.timer);
          push();
          s.chain = s.chain
            .then(async () => {
              const heard = (await post(`/api/speech/stream/${await s.ready}/end`, undefined)).trim();
              vlog("phrase_end", { text: heard, ms: Math.round(performance.now() - t0) });
              if (heard === "") {
                if (!duringReply) setNote("I did not catch that. Say it again, or type it.");
                return;
              }
              if (stopped) return;
              // "stop", "cancel", "never mind": said alone, they stop Warren and are not sent as a question
              if (STOP_PHRASE.test(heard)) {
                setText("");
                stopAll("voice");
                return;
              }
              if (duringReply) {
                // Warren's own voice coming back is not a question
                if (isEcho(heard, lastSpokenText())) {
                  vlog("echo_ignored", { text: heard });
                  setText("");
                  return;
                }
                // a person speaking over Warren: it stops and listens
                vlog("barge_in", { text: heard });
                stopWarren();
              }
              show(heard);
              input.current?.focus();
              if (voiceAutoSend()) {
                setNote("");
                sendRef.current(heard, true);
              } else
                setNote(
                  "Check the words, fix them if needed, then press Enter. Nothing happens until you do.",
                );
            })
            .catch((err) => {
              vlog("phrase_error", { message: err instanceof Error ? err.message : String(err) });
              setNote("I could not turn that into words. Please type it instead.");
            });
        },
      };
    },
    [stopAll],
  );

  const startListening = useCallback(async () => {
    setNote("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setNote("This computer has no microphone available here. You can type instead.");
      return;
    }
    stopSpeaking();
    try {
      // the microphone and the speech check are asked for together, so speaking right after the key is not lost
      const [status, stream] = await Promise.all([
        qc.fetchQuery({
          queryKey: ["speech-status"],
          queryFn: () =>
            api<{ available: boolean; languages?: string[] }>("/api/speech/status").catch(() => ({
              available: false,
              languages: [] as string[],
            })),
          staleTime: 5_000,
        }),
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }),
      ]);
      const ready = status.available === true;
      // the browser resamples the microphone to 16 kHz, which is what the recogniser expects
      const ctx = new AudioContext({ sampleRate: 16_000 });
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      // a little more sensitive than before, and a second of sound is kept from before the first word, so a short first word ("Add") is not lost
      const vad = createVad({ threshold: 0.08, minSpeechMs: 90, endSilenceMs: 800, earlyEndSilenceMs: 400 });
      vadRef.current = vad;
      const state: {
        stream: MediaStream;
        ctx: AudioContext;
        raf: number;
        node?: ScriptProcessorNode;
        idle?: number;
      } = {
        stream,
        ctx,
        raf: 0,
      };

      // the phrase being recorded: a little before the first word, up to the pause after the last
      const preroll: Float32Array[] = [];
      let phrase: ReturnType<typeof beginPhrase> | null = null;
      let phraseSamples = 0;
      const MAX_SAMPLES = 16_000 * 25;
      if (ready) {
        const node = ctx.createScriptProcessor(1024, 1, 1);
        // a quiet voice is brought up to a steady level before it is read (a small model hears a faint one badly); the level it is
        // judged by stays the raw one
        let envelope = 0;
        node.onaudioprocess = (e) => {
          const raw = e.inputBuffer.getChannelData(0);
          // while Warren works or speaks the microphone stays open, but a sound has to be louder to count (its own voice comes
          // back faintly): what is heard then is "stop", an interruption, or an echo of Warren's own words, which is dropped
          const level = rmsLevel(raw) * (muted.current ? 0.5 : 1);
          let peak = 0;
          for (let i = 0; i < raw.length; i++) peak = Math.max(peak, Math.abs(raw[i] as number));
          envelope = Math.max(peak, envelope * 0.995);
          const gain = envelope < 0.01 ? 1 : Math.min(6, Math.max(1, 0.35 / envelope));
          const chunk = new Float32Array(raw.length);
          for (let i = 0; i < raw.length; i++)
            chunk[i] = Math.max(-1, Math.min(1, (raw[i] as number) * gain));
          const verdict = vad.push(level, performance.now());
          if (verdict === "speech") lastHeardAt.current = Date.now();
          if (verdict === "speech" && !phrase) {
            phrase = beginPhrase(preroll, muted.current);
            phraseSamples = preroll.reduce((n, c) => n + c.length, 0);
            preroll.length = 0;
          }
          if (phrase) {
            phrase.add(chunk);
            phraseSamples += chunk.length;
          } else {
            preroll.push(chunk);
            if (preroll.length > 16) preroll.shift();
          }
          if (phrase && (verdict === "ended" || phraseSamples >= MAX_SAMPLES)) {
            phrase.finish();
            phrase = null;
            phraseSamples = 0;
            vad.reset();
          }
        };
        source.connect(node);
        node.connect(ctx.destination); // a recorder only runs while it is connected; it makes no sound
        state.node = node;
      }

      // a small, smooth waveform: the level rises quickly and falls slowly, and each bar follows it with its own gentle sway
      const level = { v: 0 };
      const frame = (t: number) => {
        analyser.getFloatTimeDomainData(buf);
        const target = Math.min(1, rmsLevel(buf) * 1.6);
        level.v += (target - level.v) * (target > level.v ? 0.45 : 0.1);
        const c = canvas.current;
        const g = c?.getContext("2d");
        if (c && g) {
          const dpr = window.devicePixelRatio || 1;
          const w = c.clientWidth;
          const h = c.clientHeight;
          if (c.width !== Math.round(w * dpr)) {
            c.width = Math.round(w * dpr);
            c.height = Math.round(h * dpr);
          }
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.clearRect(0, 0, w, h);
          g.fillStyle = getComputedStyle(c).color;
          const slot = w / BARS;
          const bar = Math.max(2, slot * 0.5);
          for (let i = 0; i < BARS; i++) {
            const bell = 1 - Math.abs((i - (BARS - 1) / 2) / ((BARS - 1) / 2)) ** 1.6 * 0.7;
            const sway = 0.75 + 0.25 * Math.sin(t / 180 + i * 0.9);
            const bh = Math.max(bar, level.v * h * bell * sway);
            const x = i * slot + (slot - bar) / 2;
            g.beginPath();
            g.roundRect(x, (h - bh) / 2, bar, bh, bar / 2);
            g.fill();
          }
        }
        state.raf = requestAnimationFrame(frame);
      };
      state.raf = requestAnimationFrame(frame);
      audio.current = state;
      lastHeardAt.current = Date.now();
      state.idle = window.setInterval(() => {
        if (conversation.current && !muted.current && Date.now() - lastHeardAt.current > 45_000) {
          vlog("idle_stop", {});
          stopListening();
          setNote(`Stopped listening. Press ${getShortcutBindings().voice || "Ctrl+Space"} to talk again.`);
        }
      }, 5_000);
      vlog("listen_start", { speech: ready, lang: speakRef.current });
      setListening(true);
      input.current?.focus(); // the words appear in the box, and Enter or typing works at once
      setNote(
        ready
          ? "Listening. Say what you want: the words appear as you speak, and it is sent when you pause."
          : "The microphone works, but the speech files are not on this computer yet. They download by themselves (Settings, Shortcuts and voice). Type your request meanwhile.",
      );
    } catch (err) {
      vlog("mic_error", { name: (err as { name?: string } | null)?.name ?? String(err) });
      setNote(microphoneProblem(err));
      setListening(false);
    }
  }, [beginPhrase, qc, stopListening]);

  const close = useCallback(() => {
    stopListening();
    setOpen(false);
    setNote("");
  }, [stopListening]);

  // the shortcut (Ctrl+Space unless the person changed it) opens the pill and starts listening, or closes it
  useEffect(() => {
    const toggle = () => {
      if (!voiceEnabled()) return;
      if (!docked && dockedMounted > 0) return;
      // while Warren is working or speaking, the key stops that first
      if (busyRef.current || document.documentElement.dataset.speaking === "1") {
        stopAll("key");
        return;
      }
      if (!docked && !openRef.current) {
        wantListen.current = true;
        setOpen(true);
        return;
      }
      // open: the key is the microphone's switch
      if (audio.current) stopListening();
      else void startListening();
    };
    window.addEventListener(VOICE_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(VOICE_TOGGLE_EVENT, toggle);
  }, [docked, startListening, stopListening, stopAll]);
  useEffect(() => {
    if (open) {
      setShowReply(true);
      if (wantListen.current) {
        wantListen.current = false;
        void startListening();
      } else setTimeout(() => input.current?.focus(), 0);
    } else stopListening();
  }, [open, startListening, stopListening]);
  useEffect(() => stopListening, [stopListening]);
  useEffect(() => {
    if (!docked) return;
    dockedMounted++;
    return () => {
      dockedMounted--;
    };
  }, [docked]);
  useEffect(() => {
    if (!enabled && !docked) close();
  }, [enabled, docked, close]);
  useEffect(() => {
    if (!open && !docked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // the first Escape stops what Warren is doing or saying; the next one closes the pill
      if (busyRef.current || document.documentElement.dataset.speaking === "1") stopAll("escape");
      else if (!docked) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, docked, close, stopAll]);
  // after an answer the microphone is listening again: say so
  useEffect(() => {
    if (listening && !w.busy && !speaking && conversation.current)
      setNote("Listening. Ask the next question, or press Escape to stop.");
  }, [listening, w.busy, speaking]);

  async function send(message: string, spoken = false) {
    const t = message.trim();
    if (!t || w.busy) return;
    // a spoken question leaves the microphone on for the next one; a typed one does not
    if (spoken && audio.current) conversation.current = true;
    else stopListening();
    vlog("send", { text: t, spoken });
    setShowReply(true);
    setText("");
    setNote("");
    await w.ask(t, { spoken });
  }
  sendRef.current = (m, spoken) => void send(m, spoken);

  async function upload(list: File[]) {
    if (!list.length) return;
    if (list.length > 10) {
      toast.error("Choose up to 10 files at a time. Upload more in another batch.");
      return;
    }
    const failed: string[] = [];
    let saved = 0;
    for (const file of list) {
      const form = new FormData();
      form.append("title", file.name.replace(/\.[^.]+$/, ""));
      form.append("docType", "other");
      form.append("file", file);
      try {
        const res = await fetch("/api/documents", {
          method: "POST",
          body: form,
          headers: { "X-Financer-CSRF": "1" },
          credentials: "same-origin",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new ApiError(res.status, "upload_failed", body.error?.message ?? "Upload failed");
        }
        saved++;
      } catch {
        failed.push(file.name);
      }
    }
    await qc.invalidateQueries({ queryKey: ["documents"] });
    if (failed.length) toast.error(`${saved} saved; failed: ${failed.join(", ")}`);
    else toast.success(`${saved} file${saved === 1 ? "" : "s"} saved in Documents.`);
  }

  if (!enabled && !docked) return null;
  const key = getShortcutBindings().voice || "Ctrl+Space";
  const onWarrenPage = location.pathname.startsWith("/assistant");
  // the answer shows in a card above the pill, except where the conversation is already on screen
  const popover = !docked && !onWarrenPage && showReply && (w.turns.length > 0 || w.busy);
  const phase = w.busy ? "Working on it" : listening ? "Listening" : speaking ? "Speaking" : "";

  const pill = (
    <section
      className={docked ? "w-full" : "pointer-events-auto relative w-[min(40rem,calc(100vw-1.5rem))]"}
      aria-label={trl("Voice and quick ask")}
      data-testid="voice-pill"
    >
      {popover ? (
        <div
          className="absolute inset-x-0 bottom-full mb-2 max-h-[min(26rem,55vh)] overflow-hidden rounded-2xl border border-border bg-card shadow-lg"
          data-testid="voice-reply"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-1 top-1 z-10"
            aria-label={trl("Hide the answer")}
            onClick={() => setShowReply(false)}
          >
            <X aria-hidden="true" />
          </Button>
          <div className="flex max-h-[min(26rem,55vh)] flex-col">
            <WarrenTurns showStarters={false} />
          </div>
        </div>
      ) : null}
      <div className="flex items-center gap-1.5 rounded-full border border-border bg-card p-1.5 shadow-lg">
        <input
          ref={files}
          type="file"
          multiple
          className="sr-only"
          aria-label={trl("Choose a file to attach")}
          accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.docx,.xlsx"
          onChange={(e) => {
            const list = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            void upload(list);
          }}
        />
        <Button
          type="button"
          variant={listening ? "primary" : "secondary"}
          size="icon"
          className="rounded-full"
          aria-label={listening ? "Stop the microphone" : "Start the microphone"}
          aria-pressed={listening}
          onClick={() => (listening ? stopListening() : void startListening())}
        >
          {listening ? <Square className="fill-current" aria-hidden="true" /> : <Mic aria-hidden="true" />}
        </Button>
        <canvas
          ref={canvas}
          aria-hidden="true"
          data-testid="voice-wave"
          className={`pointer-events-none h-6 w-16 shrink-0 text-primary ${listening ? "" : "hidden"}`}
        />
        <form
          className="flex min-w-0 flex-1 items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <input
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            aria-label={trl("What would you like to do?")}
            placeholder={listening ? trl("Listening… speak now") : trl("Say or type what you want")}
            className="min-h-9 min-w-0 flex-1 rounded-full border-0 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-0"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label={trl("Add a file")}
            onClick={() => files.current?.click()}
          >
            <Plus aria-hidden="true" />
          </Button>
          {speaking || w.busy ? (
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="rounded-full"
              aria-label={trl("Stop")}
              title={trl("Stop what Warren is doing or saying")}
              data-testid="voice-stop"
              onClick={() => stopAll("button")}
            >
              <VolumeX aria-hidden="true" />
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            size="icon"
            className="rounded-full"
            aria-label={trl("Send")}
            disabled={!text.trim() || w.busy}
          >
            {w.busy ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Send aria-hidden="true" />
            )}
          </Button>
          {!docked ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="rounded-full"
              aria-label={trl("Close")}
              onClick={close}
            >
              <X aria-hidden="true" />
            </Button>
          ) : null}
        </form>
      </div>
      <p
        role="status"
        className="mt-1.5 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground"
        data-testid="voice-note"
      >
        {phase ? (
          <span className="inline-flex items-center gap-1 font-medium text-foreground">
            {speaking && !w.busy && !listening ? <Volume2 className="size-3" aria-hidden="true" /> : null}
            {phase}
          </span>
        ) : null}
        <span>
          {note ||
            `Enter sends · Esc stops, then closes · ${key} talks or stops. Nothing changes until you accept it.`}
        </span>
      </p>
    </section>
  );

  if (docked) return pill;
  return (
    // one row at the end of the main area, centred in it whatever is beside it; it takes no room and stays at the bottom of the window
    <div
      className="pointer-events-none sticky bottom-20 z-40 mt-auto bg-gradient-to-t from-background from-70% to-transparent pb-1 pt-8 lg:bottom-0 lg:pb-4"
      data-testid="voice-pill-host"
    >
      <div className="flex justify-center">
        {open ? (
          pill
        ) : (
          <button
            type="button"
            className="pointer-events-auto flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm shadow-lg hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setOpen(true)}
            aria-label={`Ask Warren by voice or typing (${key})`}
            data-testid="voice-pill-closed"
          >
            <Mic className="size-4 text-primary-text" aria-hidden="true" />
            <span className="text-muted-foreground">Ask · {key}</span>
          </button>
        )}
      </div>
    </div>
  );
}
