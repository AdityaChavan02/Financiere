import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Mic, MicOff, Send, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { invalidateMoney } from "@/lib/queries";
import { getShortcutBindings } from "@/lib/shortcuts";
import {
  createVad,
  describeInput,
  floatToPcm16,
  isMoneyAction,
  microphoneProblem,
  rmsLevel,
  VOICE_SETTINGS_EVENT,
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
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState("");
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [decided, setDecided] = useState<Record<string, { state: Decision; message?: string }>>({});
  const [conversationId, setConversationId] = useState<string | undefined>();
  // is a speech model installed? asked once the pill is opened; without one the pill still takes typing
  const speech = useQuery({
    queryKey: ["speech-status"],
    queryFn: () => api<{ available: boolean; model: string }>("/api/speech/status").catch(() => ({ available: false, model: "" })),
    enabled: open,
    staleTime: 5 * 60_000,
  });
  const speechReady = speech.data?.available === true;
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

  /** Sends one finished phrase to this computer's recogniser and puts the words in the box for the person to check. */
  const hear = useCallback(async (samples: Float32Array) => {
    setNote("Working out what you said…");
    try {
      const res = await fetch("/api/speech/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Financer-CSRF": "1" },
        body: floatToPcm16(samples),
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(String(res.status));
      const { text: heard } = (await res.json()) as { text: string };
      if (heard.trim() === "") {
        setNote("I did not catch that. Try again, or type it.");
        return;
      }
      setText(heard.trim());
      setNote("Check the words, fix them if needed, then press Enter. Nothing happens until you do.");
      input.current?.focus();
    } catch {
      setNote("I could not turn that into words. Please type it instead.");
    }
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
      const state: { stream: MediaStream; ctx: AudioContext; raf: number; node?: ScriptProcessorNode } = { stream, ctx, raf: 0 };

      // the phrase being recorded: a little before the first word, up to the pause after the last
      const preroll: Float32Array[] = [];
      let phrase: Float32Array[] | null = null;
      let phraseSamples = 0;
      const MAX_SAMPLES = 16_000 * 25;
      if (speechReady) {
        const node = ctx.createScriptProcessor(2048, 1, 1);
        node.onaudioprocess = (e) => {
          const chunk = new Float32Array(e.inputBuffer.getChannelData(0));
          const verdict = vad.push(rmsLevel(chunk), performance.now());
          if (verdict === "speech" && !phrase) {
            phrase = [...preroll];
            phraseSamples = phrase.reduce((n, c) => n + c.length, 0);
          }
          if (phrase) {
            phrase.push(chunk);
            phraseSamples += chunk.length;
          } else {
            preroll.push(chunk);
            if (preroll.length > 4) preroll.shift();
          }
          if (phrase && (verdict === "ended" || phraseSamples >= MAX_SAMPLES)) {
            const all = new Float32Array(phraseSamples);
            let at = 0;
            for (const c of phrase) {
              all.set(c, at);
              at += c.length;
            }
            phrase = null;
            phraseSamples = 0;
            vad.reset();
            void hear(all);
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
          ? "Listening. Say what you want, then pause. The words appear here for you to check."
          : "The microphone works, but turning speech into words is not installed yet. Type your request instead.",
      );
    } catch (err) {
      setNote(microphoneProblem(err));
      setListening(false);
    }
  }, [speechReady, hear]);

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
    const message = text.trim();
    if (!message || busy) return;
    stopListening();
    setBusy(true);
    setReply("");
    setProposals([]);
    setDecided({});
    try {
      const r = await api<{ conversationId: string; reply: string; proposals: Proposal[] }>("/api/agent/messages", {
        method: "POST",
        body: { message, conversationId },
      });
      setConversationId(r.conversationId);
      setReply(r.reply || "I did not have anything to add.");
      setProposals(r.proposals);
      setText("");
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

  if (!enabled) return null;
  const key = getShortcutBindings().voice || "Ctrl+Space";
  const place = "fixed bottom-20 left-1/2 z-40 -translate-x-1/2 md:bottom-4";

  return createPortal(
    open ? (
      <section
        className={`${place} w-[min(36rem,calc(100vw-1.5rem))] rounded-2xl border border-border bg-card p-3 shadow-lg`}
        aria-label="Voice and quick ask"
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
                aria-label="What would you like to do?"
                placeholder="Say or type what you want, then press Enter"
                className="min-h-10 w-full rounded-full border border-input bg-background px-4 text-sm"
              />
            </div>
            <Button type="submit" variant="primary" size="icon" aria-label="Send" disabled={!text.trim() || busy}>
              <Send aria-hidden="true" />
            </Button>
          </form>
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={close}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <p role="status" className="mt-2 text-xs text-muted-foreground" data-testid="voice-note">
          {note || `Enter sends · Esc closes · ${key} opens this from anywhere. Nothing changes until you accept it.`}
        </p>

        {reply ? (
          <div className="mt-3 space-y-3" aria-live="polite">
            <p className="text-sm" data-testid="voice-reply">
              {reply}
            </p>
            {proposals.length > 1 && waiting.length > 0 ? (
              <div className="flex gap-2">
                <Button size="sm" variant="primary" onClick={() => waiting.forEach((p) => void decide(p, true))}>
                  Accept all
                </Button>
                <Button size="sm" variant="secondary" onClick={() => waiting.forEach((p) => void decide(p, false))}>
                  Skip all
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
                      <p className="mt-0.5 text-xs text-warning">This changes your money, so it waits for your tap.</p>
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
                          Skip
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
