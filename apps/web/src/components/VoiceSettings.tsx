import { useSyncExternalStore } from "react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Switch } from "@/components/ui/menu";
import { setVoiceEnabled, VOICE_SETTINGS_EVENT, voiceEnabled } from "@/lib/voice";

const subscribe = (fn: () => void) => {
  window.addEventListener(VOICE_SETTINGS_EVENT, fn);
  return () => window.removeEventListener(VOICE_SETTINGS_EVENT, fn);
};

/** The voice pill is on unless the person turns it off here. Its key is in the shortcut list below. */
export function VoiceSettings() {
  const on = useSyncExternalStore(subscribe, voiceEnabled, () => true);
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
      </CardBody>
    </Card>
  );
}
