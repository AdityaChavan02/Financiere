import { Select } from "@/components/ui/select";
import { LANGUAGES, setLanguage, trl, useLanguage } from "@/lib/i18n";

/**
 * The language choice on the very first screen, before anyone signs in or registers. Each language is named in its own
 * script so a person can find theirs without reading English; the screen changes the moment one is picked and the
 * choice is kept on this device (the same one Settings shows).
 */
export function AuthLanguage() {
  const current = useLanguage();
  return (
    <Select
      aria-label={trl("Language")}
      className="w-auto min-w-32"
      value={current}
      onValueChange={setLanguage}
      options={LANGUAGES.map((l) => ({ value: l.code, label: l.native }))}
    />
  );
}
