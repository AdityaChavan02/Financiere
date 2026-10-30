import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { languageChosen, setLanguage, useLanguage } from "@/lib/i18n";
import { languageSync } from "@/lib/language-sync";
import { qk, useUserPreferences } from "@/lib/queries";

/** Renders nothing: keeps this device's screen language and the signed-in person's saved language in step. */
export function LanguageSync() {
  const device = useLanguage();
  const prefs = useUserPreferences();
  const qc = useQueryClient();
  const first = useRef(true);
  const save = useMutation({
    mutationFn: (language: string) => api("/api/user-preferences", { method: "PATCH", body: { language } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.userPreferences }),
  });

  useEffect(() => {
    if (!prefs.isSuccess || save.isPending) return;
    const action = languageSync({
      saved: prefs.data.language ?? null,
      device,
      chosenHere: languageChosen(),
      first: first.current,
    });
    first.current = false;
    if (!action) return;
    if ("apply" in action) setLanguage(action.apply);
    else save.mutate(action.save);
  }, [prefs.isSuccess, prefs.data?.language, device, save.isPending, save.mutate]);

  return null;
}
