import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useDesktopStatus } from "@/lib/desktop";
import { errorMessage } from "@/lib/queries";

import { trl } from "@/lib/i18n";
/** Shown only in the Windows app: whether this computer signs in without the password, and how to stop that. */
export function RememberThisComputer() {
  const status = useDesktopStatus();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!status.data?.enabled) return null;

  async function forget() {
    setBusy(true);
    try {
      await api("/api/desktop/remember", { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: ["desktop-status"] });
      toast.success("This computer will ask for your password next time.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mt-4">
      <CardHeader
        title={trl("This computer")}
        description={trl("Whether Financiere opens without asking for your password.")}
      />
      <CardBody className="space-y-3 text-sm">
        {status.data.remembered ? (
          <>
            <p>
              {trl("This computer is remembered. Financiere opens straight to your books. Your password is never saved: only a code that can be cancelled, kept encrypted and locked to this Windows account.")}
            </p>
            <Button variant="secondary" loading={busy} onClick={() => void forget()}>
              {trl("Forget this computer")}
            </Button>
          </>
        ) : (
          <p className="text-muted-foreground">
            {trl("This computer is not remembered, so Financiere asks for your password each time. Tick “Remember me on this computer” when you sign in to change that.")}
          </p>
        )}
      </CardBody>
    </Card>
  );
}
