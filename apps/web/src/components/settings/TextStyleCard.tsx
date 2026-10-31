import { Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { trl } from "@/lib/i18n";
import { useMe } from "@/lib/queries";
import {
  addFont,
  FAMILIES,
  FONT_FILE_TYPES,
  listFonts,
  removeFont,
  SCALE_MAX,
  SCALE_MIN,
  SCALE_STEPS,
  type StoredFont,
  type TextWeight,
  useTextStyle,
} from "@/lib/text-style";
import { cn } from "@/lib/utils";

const WEIGHTS: { id: TextWeight; label: string }[] = [
  { id: "light", label: "Lighter" },
  { id: "regular", label: "Normal" },
  { id: "bold", label: "Bolder" },
];

const choice = (on: boolean) =>
  cn(
    "min-h-10 cursor-pointer rounded-lg border-2 px-3 text-sm font-medium transition-colors",
    on ? "border-primary bg-primary-soft text-primary-text" : "border-border hover:bg-accent",
  );

/** Text size, style and weight, and the person's own font files. Applies at once, to this person only, on this device. */
export function TextStyleCard() {
  const me = useMe();
  const userId = me.data?.user.id;
  const [style, setStyle] = useTextStyle(userId);
  const [fonts, setFonts] = useState<StoredFont[]>([]);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (userId) void listFonts(userId).then(setFonts);
  }, [userId]);

  async function add(f: File | undefined) {
    if (!f || !userId) return;
    try {
      const font = await addFont(userId, f);
      setFonts((all) => [...all, font]);
      setStyle({ ...style, family: `custom:${font.id}` });
      toast.success(`${font.name} added and in use.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That font could not be added.");
    }
  }
  async function remove(f: StoredFont) {
    if (!userId) return;
    await removeFont(userId, f.id);
    setFonts((all) => all.filter((x) => x.id !== f.id));
    if (style.family === `custom:${f.id}`) setStyle({ ...style, family: "default" });
  }

  return (
    <Card className="mb-4">
      <CardHeader
        title={trl("Text size and style")}
        description={trl(
          "Make the text larger, change the style or weight, or use a font file of your own. This is kept for you only, on this device.",
        )}
      />
      <CardBody className="space-y-6">
        <div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="text-size" className="text-sm font-medium">
              {trl("Text size")}
            </label>
            <span className="text-sm text-muted-foreground">{style.scale}%</span>
          </div>
          <input
            id="text-size"
            type="range"
            min={SCALE_MIN}
            max={SCALE_MAX}
            step={5}
            value={style.scale}
            onChange={(e) => setStyle({ ...style, scale: Number(e.target.value) })}
            className="mt-2 w-full accent-[var(--brand)]"
          />
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={trl("Common sizes")}>
            {SCALE_STEPS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={style.scale === s}
                className={choice(style.scale === s)}
                onClick={() => setStyle({ ...style, scale: s })}
              >
                {s}%
              </button>
            ))}
          </div>
        </div>

        <div role="radiogroup" aria-label={trl("Text style")}>
          <p className="text-sm font-medium">{trl("Style")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {FAMILIES.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={style.family === f.id}
                className={choice(style.family === f.id)}
                style={f.stack ? { fontFamily: f.stack } : undefined}
                onClick={() => setStyle({ ...style, family: f.id })}
              >
                {f.label}
              </button>
            ))}
            {fonts.map((f) => (
              <span key={f.id} className="inline-flex">
                <button
                  type="button"
                  role="radio"
                  aria-checked={style.family === `custom:${f.id}`}
                  className={cn(choice(style.family === `custom:${f.id}`), "rounded-r-none")}
                  onClick={() => setStyle({ ...style, family: `custom:${f.id}` })}
                >
                  {f.name}
                </button>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="rounded-l-none"
                  aria-label={`${trl("Remove")} ${f.name}`}
                  onClick={() => void remove(f)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </span>
            ))}
          </div>
        </div>

        <div role="radiogroup" aria-label={trl("Text weight")}>
          <p className="text-sm font-medium">{trl("Weight")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {WEIGHTS.map((w) => (
              <button
                key={w.id}
                type="button"
                role="radio"
                aria-checked={style.weight === w.id}
                className={choice(style.weight === w.id)}
                onClick={() => setStyle({ ...style, weight: w.id })}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <input
            ref={file}
            type="file"
            accept={FONT_FILE_TYPES}
            className="sr-only"
            aria-label={trl("Choose a font file")}
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              void add(f);
            }}
          />
          <Button type="button" variant="secondary" onClick={() => file.current?.click()}>
            <Upload aria-hidden="true" /> {trl("Add my own font")}
          </Button>
          <p className="mt-2 text-xs text-muted-foreground">
            {trl(
              "A .woff2, .woff, .ttf or .otf file up to 3 MB. It stays in this browser and is used only for you. Use fonts you are allowed to use.",
            )}
          </p>
        </div>

        <p className="rounded-lg border border-border p-4 text-sm" data-testid="text-preview">
          {trl(
            "The quick brown fox jumps over the lazy dog. Money in 12,500.00, money out 8,240.50, left to spend 4,259.50.",
          )}
        </p>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setStyle({ scale: 100, family: "default", weight: "regular" })}
        >
          {trl("Back to the standard text")}
        </Button>
      </CardBody>
    </Card>
  );
}
