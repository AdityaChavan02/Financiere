import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Mic, MicOff, Send, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { useLanguage, trl } from "@/lib/i18n";
import { useSimpleMode } from "@/lib/simple-mode";
import { useTheme } from "@/lib/theme";
import { type Choice, choicesOf, runUiCommands, type UiCommand } from "@/lib/ui-commands";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { invalidateMoney, useAccounts } from "@/lib/queries";
import { spokenConfirmation } from "@/lib/voice-confirm";
import { getShortcutBindings } from "@/lib/shortcuts";
import {
  createVad,
  looksComplete,
  type Vad,
  describeInput,
  floatToPcm16,
  isMoneyAction,
  microphoneProblem,
  rmsLevel,
  languageToHear,
  replyVoiceLanguage,
  speakReplies,
  speakReply,
  stopSpeaking,
  speechLanguage,
  VOICE_SETTINGS_EVENT,
  voiceAutoSend,
  voiceEnabled,
} from "@/lib/voice";

export const VOICE_TOGGLE_EVENT = "financiere:voice-toggle";

interface Proposal {
  runId: string;
  action: string;
  description: string;
  riskClass: string;
  input: Record<string, unknown>;
}
type Decision = "waiting" | "done" | "skipped" | "failed";

const NEON = "#39ff14";

const subscribe = (fn: () => void) => {
  window.addEventListener(VOICE_SETTINGS_EVENT, fn);
  return () => window.removeEventListener(VOICE_SETTINGS_EVENT, fn);
};

/**
 * The voice pill: a small pill at the bottom of every screen. It shows the live microphone level as a waveform, takes
 * typed text (and, once a recogniser is installed, spoken words), and hands the text to Warren. Whatever Warren
 * prepares is shown here as cards: nothing that changes money happens until the person taps Accept on a card.
 * Nothing in here sends audio anywhere: the level is read and drawn on this computer and then thrown away.
 */
export function VoicePill() {
  const enabled = useSyncExternalStore(subscribe, voiceEnabled, () => true);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const vadRef = useRef<Vad | null>(null);
  const goTo = useNavigate();
  const theme = useTheme();
  const simple = useSimpleMode();
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState("");
  const accounts = useAccounts();
  const [choices, setChoices] = useState<Choice[]>([]);
  const [asked, setAsked] = useState("");
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [decided, setDecided] = useState<Record<string, { state: Decision; message?: string }>>({});
  const [conversationId, setConversationId] = useState<string | undefined>();
  // is a speech model installed? asked once the pill is opened; without one the pill still takes typing
  const speech = useQuery({
    queryKey: ["speech-status"],
    queryFn: () => api<{ available: boolean; model: string; languages?: string[] }>("/api/speech/status").catch(() => ({ available: false, model: "", languages: [] as string[] })),
    enabled: open,
    staleTime: 5 * 60_000,
  });
  const speechReady = speech.data?.available === true;
  // the phrase is heard in the language the screens are shown in when the install can hear it, and in English otherwise
  const screenLanguage = useLanguage();
  const speakRef = useRef("en");
  const chosen = useSyncExternalStore(subscribe, speechLanguage, () => "auto");
  speakRef.current = languageToHear(chosen, screenLanguage, speech.data?.languages);
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const audio = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number; node?: ScriptProcessorNode } | null>(null);

  const stopListening = useCallback(() => {
    const a = audio.current;
    audio.current = null;
    if (a) {
      cancelAnimationFrame(a.raf);
      if (a.node) {
        a.node.onaudioprocess = null;
        a.node.disconnect();
      }
      for (const t of a.stream.getTracks()) t.stop(); // the microphone is released, not just hidden
      void a.ctx.close();
    }
    setListening(false);
  }, []);

  /**
   * One spoken phrase, heard live. It is sent to this computer's recogniser in pieces while the person is still
   * speaking, and the words so far appear in the box each time; when they pause, the whole phrase is read once more.
   */
  const sendRef = useRef<(message: string) => void>(() => undefined);
  const beginPhrase = useCallback((first: Float32Array[]) => {
    const s = {
      pending: [...first],
      ready: api<{ id: string }>(`/api/speech/stream?lang=${speakRef.current}`, { method: "POST" }).then((r) => r.id),
      chain: Promise.resolve(),
      timer: 0,
    };
    const post = (path: string, body: ArrayBuffer | undefined) =>
      fetch(path, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Financer-CSRF": "1" }, body, credentials: "same-origin" }).then(
        async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          return ((await res.json()) as { text: string }).text;
        },
      );
    const join = (chunks: Float32Array[]) => {
      const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      return all;
    };
    const push = () => {
      const chunks = s.pending.splice(0);
      if (chunks.length === 0) return;
      const body = floatToPcm16(join(chunks));
      s.chain = s.chain
        .then(async () => {
          const heard = await post(`/api/speech/stream/${await s.ready}/chunk`, body);
          setText(heard);
          // a pause after words that already read as a finished sentence ends the phrase sooner
          vadRef.current?.hint(looksComplete(heard));
        })
        .catch(() => undefined);
    };
    s.timer = window.setInterval(push, 300);
    return {
      add: (c: Float32Array) => s.pending.push(c),
      finish: () => {
        window.clearInterval(s.timer);
        push();
        s.chain = s.chain
          .then(async () => {
            const heard = (await post(`/api/speech/stream/${await s.ready}/end`, undefined)).trim();
            if (heard === "") {
              setNote("I did not catch that. Try again, or type it.");
              return;
            }
            setText(heard);
            input.current?.focus();
            if (voiceAutoSend()) {
              setNote("Sent. Nothing changes until you accept it.");
              sendRef.current(heard);
            } else setNote("Check the words, fix them if needed, then press Enter. Nothing happens until you do.");
          })
          .catch(() => setNote("I could not turn that into words. Please type it instead."));
      },
      cancel: () => {
        window.clearInterval(s.timer);
        void s.ready.then((id) => fetch(`/api/speech/stream/${id}/end`, { method: "POST", headers: { "X-Financer-CSRF": "1" }, credentials: "same-origin" })).catch(() => undefined);
      },
    };
  }, []);

  const startListening = useCallback(async () => {
    setNote("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setNote("This computer has no microphone available here. You can type instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // the browser resamples the microphone to 16 kHz, which is what the recogniser expects
      const ctx = new AudioContext({ sampleRate: 16_000 });
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const bars: number[] = new Array(32).fill(0);
      const vad = createVad();
      vadRef.current = vad;
      const state: { stream: MediaStream; ctx: AudioContext; raf: number; node?: ScriptProcessorNode } = { stream, ctx, raf: 0 };

      // the phrase being recorded: a little before the first word, up to the pause after the last
      const preroll: Float32Array[] = [];
      let phrase: ReturnType<typeof beginPhrase> | null = null;
      let phraseSamples = 0;
      const MAX_SAMPLES = 16_000 * 25;
      if (speechReady) {
        const node = ctx.createScriptProcessor(2048, 1, 1);
        node.onaudioprocess = (e) => {
          const chunk = new Float32Array(e.inputBuffer.getChannelData(0));
          const verdict = vad.push(rmsLevel(chunk), performance.now());
          if (verdict === "speech" && !phrase) {
            phrase = beginPhrase(preroll);
            phraseSamples = preroll.reduce((n, c) => n + c.length, 0);
            preroll.length = 0;
          }
          if (phrase) {
            phrase.add(chunk);
            phraseSamples += chunk.length;
          } else {
            preroll.push(chunk);
            if (preroll.length > 4) preroll.shift();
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
      const frame = () => {
        analyser.getFloatTimeDomainData(buf);
        bars.push(rmsLevel(buf));
        bars.shift();
        const c = canvas.current;
        const g = c?.getContext("2d");
        if (c && g) {
          g.clearRect(0, 0, c.width, c.height);
          g.fillStyle = NEON;
          const w = c.width / bars.length;
          bars.forEach((b, i) => {
            const h = Math.max(3, b * c.height);
            g.fillRect(i * w + 1, (c.height - h) / 2, w - 2, h);
          });
        }
        state.raf = requestAnimationFrame(frame);
      };
      state.raf = requestAnimationFrame(frame);
      audio.current = state;
      setListening(true);
      setNote(
        speechReady
          ? "Listening. Say what you want: the words appear as you speak, and it is sent when you pause."
          : "The microphone works, but turning speech into words is not installed yet. Type your request instead.",
      );
    } catch (err) {
      setNote(microphoneProblem(err));
      setListening(false);
    }
  }, [speechReady, beginPhrase]);

  const close = useCallback(() => {
    stopListening();
    setOpen(false);
    setNote("");
  }, [stopListening]);

  // the shortcut (Ctrl+Space unless the person changed it) opens, or closes, the pill
  useEffect(() => {
    // while the pill is switched off the key does nothing, and nothing is left open for when it is switched back on
    const toggle = () => setOpen((o) => voiceEnabled() && !o);
    window.addEventListener(VOICE_TOGGLE_EVENT, toggle);
    return () => window.removeEventListener(VOICE_TOGGLE_EVENT, toggle);
  }, []);
  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 0);
    else stopListening();
  }, [open, stopListening]);
  useEffect(() => stopListening, [stopListening]);
  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  async function submit() {
    await send(text.trim());
  }
  async function send(message: string, forceIntent?: string) {
    if (!message || busy) return;
    stopListening();
    setBusy(true);
    setReply("");
    setChoices([]);
    setAsked(message);
    setProposals([]);
    setDecided({});
    try {
      const r = await api<{ conversationId: string; reply: string; proposals: Proposal[]; commands?: UiCommand[] }>("/api/agent/messages", {
        method: "POST",
        body: { message, conversationId, ...(forceIntent ? { forceIntent } : {}) },
      });
      setChoices(choicesOf(r.commands));
      setConversationId(r.conversationId);
      const answer = r.reply || "I did not have anything to add.";
      setReply(answer);
      const voiceLanguage = replyVoiceLanguage(screenLanguage);
      if (speakReplies() && voiceLanguage) {
        // cards waiting for a tap are read out too ("Record 450 rupees spent at Coffee House. Accept?"); English only for now
        const currencyOf = (p: { input: Record<string, unknown> }) =>
          accounts.data?.find((a) => a.id === p.input.accountId)?.currency ?? null;
        const aloud = voiceLanguage === "en" ? `${answer} ${spokenConfirmation(r.proposals ?? [], currencyOf)}`.trim() : answer;
        void speakReply(aloud, voiceLanguage).catch(() => undefined);
      }
      setProposals(r.proposals);
      setText("");
      runUiCommands(r.commands, { navigate: goTo, setTheme: theme.setChoice, setSimple: simple.setSimple });
    } catch (err) {
      setReply(
        err instanceof ApiError && err.status === 429
          ? "That is a lot of requests at once. Give it a moment and try again."
          : `I could not do that: ${err instanceof Error ? err.message : "something went wrong"}`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function decide(p: Proposal, accept: boolean) {
    try {
      const r = await api<{ status: string; error?: string }>(
        `/api/actions/runs/${p.runId}/${accept ? "confirm" : "reject"}`,
        { method: "POST" },
      );
      const ok = !accept || r.status === "succeeded";
      setDecided((d) => ({
        ...d,
        [p.runId]: { state: !accept ? "skipped" : ok ? "done" : "failed", message: r.error },
      }));
      if (accept && ok) void invalidateMoney(qc);
    } catch (err) {
      setDecided((d) => ({ ...d, [p.runId]: { state: "failed", message: err instanceof Error ? err.message : "failed" } }));
    }
  }
  const waiting = proposals.filter((p) => (decided[p.runId]?.state ?? "waiting") === "waiting");

  sendRef.current = (m) => void send(m);
  if (!enabled) return null;
  const key = getShortcutBindings().voice || "Ctrl+Space";
  const place = "fixed bottom-20 left-1/2 z-40 -translate-x-1/2 md:bottom-4";

  return createPortal(
    open ? (
      <section
        className={`${place} w-[min(36rem,calc(100vw-1.5rem))] rounded-2xl border border-border bg-card p-3 shadow-lg`}
        aria-label={trl("Voice and quick ask")}
        data-testid="voice-pill"
      >
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={listening ? "primary" : "secondary"}
            size="icon"
            aria-label={listening ? "Stop the microphone" : "Start the microphone"}
            aria-pressed={listening}
            onClick={() => (listening ? stopListening() : void startListening())}
          >
            {listening ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
          </Button>
          <form
            className="flex min-w-0 flex-1 items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="relative min-w-0 flex-1">
              <canvas
                ref={canvas}
                width={256}
                height={32}
                aria-hidden="true"
                data-testid="voice-wave"
                className={`pointer-events-none absolute inset-x-0 -top-9 h-8 w-full rounded-md bg-black/80 ${listening ? "" : "hidden"}`}
              />
              <input
                ref={input}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={2000}
                aria-label={trl("What would you like to do?")}
                placeholder={trl("Say or type what you want, then press Enter")}
                className="min-h-10 w-full rounded-full border border-input bg-background px-4 text-sm"
              />
            </div>
            <Button type="submit" variant="primary" size="icon" aria-label={trl("Send")} disabled={!text.trim() || busy}>
              <Send aria-hidden="true" />
            </Button>
          </form>
          <Button type="button" variant="ghost" size="icon" aria-label={trl("Close")} onClick={close}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <p role="status" className="mt-2 text-xs text-muted-foreground" data-testid="voice-note">
          {note || `Enter sends · Esc closes · ${key} opens this from anywhere. Nothing changes until you accept it.`}
        </p>

        {reply ? (
          <div className="mt-3 space-y-3" aria-live="polite">
            {/* a tap on the reply stops it being read aloud; the text stays on screen */}
            <p className="text-sm" data-testid="voice-reply" onClick={stopSpeaking}>
              {reply}
            </p>
            {choices.length > 0 ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label={trl("Did you mean")} data-testid="voice-choices">
                {choices.map((c) => (
                  <Button key={c.intent} size="sm" variant="secondary" onClick={() => void send(asked, c.intent)}>
                    {c.label}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={() => setChoices([])}>
                  {trl("Something else")}
                </Button>
              </div>
            ) : null}
            {proposals.length > 1 && waiting.length > 0 ? (
              <div className="flex gap-2">
                <Button size="sm" variant="primary" onClick={() => waiting.forEach((p) => void decide(p, true))}>
                  {trl("Accept all")}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => waiting.forEach((p) => void decide(p, false))}>
                  {trl("Skip all")}
                </Button>
              </div>
            ) : null}
            <ul className="space-y-2">
              {proposals.map((p) => {
                const d = decided[p.runId]?.state ?? "waiting";
                return (
                  <li key={p.runId} className="rounded-lg border border-border p-3 text-sm" data-testid="voice-proposal">
                    <p className="font-medium">{p.description}</p>
                    {isMoneyAction(p.action) ? (
                      <p className="mt-0.5 text-xs text-warning">{trl("This changes your money, so it waits for your tap.")}</p>
                    ) : null}
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                      {describeInput(p.input).map((l) => (
                        <div key={l.label} className="contents">
                          <dt className="text-muted-foreground">{l.label}</dt>
                          <dd className="break-words">{l.value}</dd>
                        </div>
                      ))}
                    </dl>
                    {d === "waiting" ? (
                      <div className="mt-3 flex gap-2">
                        <Button size="sm" variant="primary" onClick={() => void decide(p, true)}>
                          <Check aria-hidden="true" /> Accept
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void decide(p, false)}>
                          {trl("Skip")}
                        </Button>
                      </div>
                    ) : (
                      <p className={`mt-2 text-xs ${d === "done" ? "text-success" : d === "failed" ? "text-danger" : "text-muted-foreground"}`} role="status">
                        {d === "done" ? "Done." : d === "skipped" ? "Skipped. Nothing was changed." : `Could not do it${decided[p.runId]?.message ? `: ${decided[p.runId]?.message}` : "."}`}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </section>
    ) : (
      <button
        type="button"
        className={`${place} flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm shadow-lg hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        onClick={() => setOpen(true)}
        aria-label={`Ask Warren by voice or typing (${key})`}
        data-testid="voice-pill-closed"
      >
        <Mic className="size-4 text-primary-text" aria-hidden="true" />
        <span className="text-muted-foreground">Ask · {key}</span>
      </button>
    ),
    document.body,
  );
}
