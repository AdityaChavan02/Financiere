import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LANGUAGES, REVIEWED_LANGUAGES, setLanguage, useLanguage, trl } from "@/lib/i18n";

/** Pick the language the screens are shown in. Kept on this device; English is the fallback for anything not yet translated. */
export function LanguageSettings() {
  const current = useLanguage();
  return (
    <Card className="mb-4">
      <CardHeader
        title={trl("Language")}
        description={trl("The menus and buttons are shown in the language you choose. Parts of the app not translated yet stay in English.")}
      />
      <CardBody>
        <div role="radiogroup" aria-label={trl("Language")} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              role="radio"
              aria-checked={current === l.code}
              lang={l.code}
              onClick={() => setLanguage(l.code)}
              className={`flex min-h-12 flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                current === l.code ? "border-primary bg-primary-soft text-primary-text" : "border-border hover:bg-muted"
              }`}
            >
              <span className="text-base font-medium">{l.native}</span>
              <span className={`text-xs ${current === l.code ? "text-primary-text" : "text-muted-foreground"}`}>
                {l.english}
                {l.code === "en" || REVIEWED_LANGUAGES.has(l.code) ? "" : " · draft translation"}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {trl("Draft translations have not been checked by native speakers yet. If a word is wrong, tell us in Help, Write to us. Meitei, Mizo, Kokborok, Khasi, Kashmiri, Dogri, Bodo, Santali and Maithili are being added.")}
        </p>
      </CardBody>
    </Card>
  );
}
