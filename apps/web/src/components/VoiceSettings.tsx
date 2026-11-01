import { useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage, useHouseholdSettings, useMe } from "@/lib/queries";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Switch } from "@/components/ui/menu";
import { useQuery } from "@tanstack/react-query";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { LANGUAGES, trl } from "@/lib/i18n";
import {
  type ReplyEngine,
  replyEngine,
  replyVoice,
  setReplyEngine,
  setReplyVoice,
  setSpeakReplies,
  setSpeechLanguage,
  setVoiceAutoSend,
  setVoiceEnabled,
  speakReplies,
  speechLanguage,
  VOICE_SETTINGS_EVENT,
  voiceAutoSend,
  voiceEnabled,
} from "@/lib/voice";

/** What the server has installed: whether the reply voice is there, and its voice names by language. */
interface VoiceList {
  available: boolean;
  voices?: { en: string[]; hi: string[] };
}

const subscribe = (fn: () => void) => {
  window.addEventListener(VOICE_SETTINGS_EVENT, fn);
  return () => window.removeEventListener(VOICE_SETTINGS_EVENT, fn);
};

/** The voice pill is on unless the person turns it off here. Its key is in the shortcut list below. */
export function VoiceSettings() {
  const on = useSyncExternalStore(subscribe, voiceEnabled, () => true);
  const auto = useSyncExternalStore(subscribe, voiceAutoSend, () => true);
  const spoken = useSyncExternalStore(subscribe, speechLanguage, () => "auto");
  const replies = useSyncExternalStore(subscribe, speakReplies, () => true);
  const engine = useSyncExternalStore(subscribe, replyEngine, () => "system" as ReplyEngine);
  const enVoice = useSyncExternalStore(
    subscribe,
    () => replyVoice("en"),
    () => null,
  );
  const hiVoice = useSyncExternalStore(
    subscribe,
    () => replyVoice("hi"),
    () => null,
  );
  const status = useQuery({
    queryKey: ["speech-status"],
    queryFn: () =>
      api<{ available: boolean; languages?: string[] }>("/api/speech/status").catch(() => ({
        available: false,
        languages: [] as string[],
      })),
  });
  const voices = useQuery({
    queryKey: ["speech-voices"],
    queryFn: () => api<VoiceList>("/api/speech/voices").catch((): VoiceList => ({ available: false })),
  });
  const heard = LANGUAGES.filter((l) => status.data?.languages?.includes(l.code));
  const qc = useQueryClient();
  const me = useMe();
  const household = useHouseholdSettings();
  const logOn = household.data?.settings.voiceDiagnostics !== false;
  const setLog = async (on: boolean) => {
    try {
      await api("/api/settings", { method: "PATCH", body: { set: { voiceDiagnostics: on } } });
      await qc.invalidateQueries({ queryKey: ["household-settings"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const clearLog = async () => {
    try {
      await api("/api/diagnostics/voice", { method: "DELETE" });
      toast.success("The voice log is empty.");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card className="mb-4">
      <CardHeader
        title={trl("Voice and quick ask")}
        description={trl(
          "A small pill at the bottom of every screen: speak or type what you want and Warren prepares it for you to accept.",
        )}
      />
      <CardBody>
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
          <div>
            <p id="voice-pill-label" className="text-sm font-medium">
              {trl("Show the voice pill")}
            </p>
            <p className="text-sm text-muted-foreground">
              {trl(
                "On by default. Nothing is recorded or sent anywhere: the microphone level is drawn on this computer and thrown away. Anything that changes your money waits for your tap. Change the key under Ask by voice or typing, in the shortcuts below.",
              )}
            </p>
          </div>
          <Switch aria-labelledby="voice-pill-label" checked={on} onCheckedChange={setVoiceEnabled} />
        </div>
        <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
          <div>
            <p id="voice-auto-label" className="text-sm font-medium">
              {trl("Send what I say when I stop speaking")}
            </p>
            <p className="text-sm text-muted-foreground">
              {trl(
                "The words appear while you speak. With this on, a finished phrase goes to Warren by itself; anything that changes your money still waits for you to accept it. Turn it off to check and press Enter yourself. Typed requests always wait for Enter.",
              )}
            </p>
          </div>
          <Switch aria-labelledby="voice-auto-label" checked={auto} onCheckedChange={setVoiceAutoSend} />
        </div>
        <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
          <div>
            <p id="voice-language-label" className="text-sm font-medium">
              {trl("I speak to the app in")}
            </p>
            <p className="text-sm text-muted-foreground">
              {trl(
                'The language your voice is understood in. "Same as the screen" follows the language of the menus. Languages this computer cannot yet hear fall back to English.',
              )}
            </p>
          </div>
          <Select
            aria-labelledby="voice-language-label"
            aria-label={trl("Language I speak")}
            value={spoken}
            onValueChange={setSpeechLanguage}
            options={[
              { value: "auto", label: "Same as the screen" },
              ...heard.map((l) => ({ value: l.code, label: `${l.native} (${l.english})` })),
            ]}
          />
        </div>
        <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
          <div>
            <p id="voice-replies-label" className="text-sm font-medium">
              {trl("Speak replies")}
            </p>
            <p className="text-sm text-muted-foreground">
              {trl(
                "On by default. When on, Warren reads each reply aloud, in English or Hindi. Nothing is sent anywhere, and a sentence with a masked or account number is never read out.",
              )}
            </p>
          </div>
          <Switch aria-labelledby="voice-replies-label" checked={replies} onCheckedChange={setSpeakReplies} />
        </div>
        <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
          <div>
            <p id="voice-engine-label" className="text-sm font-medium">
              {trl("Voice for replies")}
            </p>
            <p className="text-sm text-muted-foreground">
              {trl(
                "This computer's own voice answers at once and needs nothing downloaded. The natural voice sounds smoother but takes several seconds a sentence on most computers, and it needs its files (Settings, the downloads above).",
              )}
            </p>
          </div>
          <Select
            aria-labelledby="voice-engine-label"
            aria-label={trl("Voice for replies")}
            value={engine}
            onValueChange={(v) => setReplyEngine(v === "natural" ? "natural" : "system")}
            options={[
              { value: "system", label: "This computer's own voice" },
              {
                value: "natural",
                label: voices.data?.available
                  ? "Natural voice (slower)"
                  : "Natural voice (not downloaded yet)",
              },
            ]}
          />
        </div>
        {voices.data?.available && voices.data.voices ? (
          <>
            <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
              <div>
                <p id="voice-en-reply-label" className="text-sm font-medium">
                  {trl("English reply voice")}
                </p>
              </div>
              <Select
                aria-labelledby="voice-en-reply-label"
                aria-label={trl("English reply voice")}
                value={enVoice ?? voices.data.voices.en[0] ?? ""}
                onValueChange={setReplyVoice}
                options={voices.data.voices.en.map((v) => ({ value: v, label: v }))}
              />
            </div>
            <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
              <div>
                <p id="voice-hi-reply-label" className="text-sm font-medium">
                  {trl("Hindi reply voice")}
                </p>
              </div>
              <Select
                aria-labelledby="voice-hi-reply-label"
                aria-label={trl("Hindi reply voice")}
                value={hiVoice ?? voices.data.voices.hi[0] ?? ""}
                onValueChange={setReplyVoice}
                options={voices.data.voices.hi.map((v) => ({ value: v, label: v }))}
              />
            </div>
          </>
        ) : null}
        <div className="mt-3 rounded-lg border border-border p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p id="voice-log-label" className="text-sm font-medium">
                {trl("Keep a voice log on this computer")}
              </p>
              <p className="text-sm text-muted-foreground">
                {trl("For finding mistakes: what was heard, how it was understood, the steps taken and what was said back are written to a file on this computer, with long numbers hidden. Nothing leaves it. Turn it off when you are done testing.")}
              </p>
            </div>
            <Switch aria-labelledby="voice-log-label" checked={logOn} onCheckedChange={(on) => void setLog(on)} />
          </div>
          {me.data?.user.role === "owner" ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button asChild variant="secondary" size="sm">
                <a href="/api/diagnostics/voice/download" download="voice-log.jsonl">
                  {trl("Download the log")}
                </a>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void clearLog()}>
                {trl("Clear the log")}
              </Button>
            </div>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}
