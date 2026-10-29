import { useSyncExternalStore } from "react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Switch } from "@/components/ui/menu";
import { setVoiceAutoSend, setVoiceEnabled, VOICE_SETTINGS_EVENT, voiceAutoSend, voiceEnabled } from "@/lib/voice";

const subscribe = (fn: () => void) => {
  window.addEventListener(VOICE_SETTINGS_EVENT, fn);
  return () => window.removeEventListener(VOICE_SETTINGS_EVENT, fn);
};

/** The voice pill is on unless the person turns it off here. Its key is in the shortcut list below. */
export function VoiceSettings() {
  const on = useSyncExternalStore(subscribe, voiceEnabled, () => true);
  const auto = useSyncExternalStore(subscribe, voiceAutoSend, () => true);
  return (
    <Card className="mb-4">
      <CardHeader
        title="Voice and quick ask"
        description="A small pill at the bottom of every screen: speak or type what you want and Warren prepares it for you to accept."
      />
      <CardBody>
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
          <div>
            <p id="voice-pill-label" className="text-sm font-medium">
              Show the voice pill
            </p>
            <p className="text-sm text-muted-foreground">
              On by default. Nothing is recorded or sent anywhere: the microphone level is drawn on this computer and
              thrown away. Anything that changes your money waits for your tap. Change the key under Ask by voice or
              typing, in the shortcuts below.
            </p>
          </div>
          <Switch aria-labelledby="voice-pill-label" checked={on} onCheckedChange={setVoiceEnabled} />
        </div>
        <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-border p-4">
          <div>
            <p id="voice-auto-label" className="text-sm font-medium">
              Send what I say when I stop speaking
            </p>
            <p className="text-sm text-muted-foreground">
              The words appear while you speak. With this on, a finished phrase goes to Warren by itself; anything that changes your
              money still waits for you to accept it. Turn it off to check and press Enter yourself. Typed requests always wait for
              Enter.
            </p>
          </div>
          <Switch aria-labelledby="voice-auto-label" checked={auto} onCheckedChange={setVoiceAutoSend} />
        </div>
      </CardBody>
    </Card>
  );
}
