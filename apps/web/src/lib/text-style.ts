/**
 * How the text looks for one person on this device: size, style (typeface) and weight, and the font files they added
 * themselves. It is kept per signed-in person, so another person on the same computer sees their own choice, and nothing is
 * sent anywhere: the settings are in local storage and the font files are in this browser's own database.
 */
import { useEffect, useSyncExternalStore } from "react";

export type TextWeight = "light" | "regular" | "bold";

export interface TextStyle {
  /** Percent of the normal size, 85 to 200. Everything is drawn in rem, so the whole screen scales with it. */
  scale: number;
  /** A built-in style id, or `custom:<id>` for a font file this person added. */
  family: string;
  weight: TextWeight;
}

export const DEFAULT_TEXT_STYLE: TextStyle = { scale: 100, family: "default", weight: "regular" };
export const SCALE_MIN = 85;
export const SCALE_MAX = 200;
export const SCALE_STEPS = [85, 100, 115, 130, 150, 175, 200] as const;
/** A font file larger than this is refused: a screen font is a few hundred KB, and a bigger one slows every page. */
export const MAX_FONT_BYTES = 3 * 1024 * 1024;
export const FONT_FILE_TYPES = ".woff2,.woff,.ttf,.otf";

/** The built-in styles. Only fonts already on the computer are named, so nothing has to be downloaded or licensed. */
export const FAMILIES: { id: string; label: string; stack: string | null }[] = [
  { id: "default", label: "Standard", stack: null },
  {
    id: "system",
    label: "This computer's own",
    stack: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  { id: "easy", label: "Easy to read", stack: 'Verdana, Tahoma, "Trebuchet MS", "Segoe UI", sans-serif' },
  { id: "serif", label: "With serifs", stack: 'Georgia, Cambria, "Times New Roman", Times, serif' },
  { id: "mono", label: "Fixed width", stack: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
];

/** Tailwind draws "normal", "medium", "semibold" and "bold" from these; shifting all four moves every weight in the app together. */
const WEIGHTS: Record<TextWeight, [number, number, number, number]> = {
  light: [300, 400, 500, 600],
  regular: [400, 500, 600, 700],
  bold: [500, 600, 700, 800],
};

export const clampScale = (n: number): number =>
  Number.isFinite(n) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(n))) : 100;

export function parseTextStyle(raw: string | null): TextStyle {
  try {
    const v = JSON.parse(raw ?? "{}") as Partial<TextStyle>;
    return {
      scale: clampScale(v.scale ?? 100),
      family: typeof v.family === "string" && v.family.length <= 60 ? v.family : "default",
      weight: v.weight === "light" || v.weight === "bold" ? v.weight : "regular",
    };
  } catch {
    return { ...DEFAULT_TEXT_STYLE };
  }
}

const key = (userId: string) => `financiere.textstyle.${userId}`;
const EVENT = "financiere:textstyle";

export function loadTextStyle(userId: string): TextStyle {
  try {
    return parseTextStyle(localStorage.getItem(key(userId)));
  } catch {
    return { ...DEFAULT_TEXT_STYLE };
  }
}

export function saveTextStyle(userId: string, style: TextStyle): void {
  try {
    localStorage.setItem(key(userId), JSON.stringify(style));
  } catch {
    /* storage blocked: the choice still applies until the page is reloaded */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { userId, style } }));
}

// ---- the person's own font files, in this browser's database

export interface StoredFont {
  id: string;
  name: string;
  data: ArrayBuffer;
}

const openDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("financiere-fonts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("fonts", { keyPath: "key" });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });

const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction("fonts", mode).objectStore("fonts"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
};

export async function listFonts(userId: string): Promise<StoredFont[]> {
  try {
    const all = await run("readonly", (s) => s.getAll() as IDBRequest<(StoredFont & { key: string })[]>);
    return all
      .filter((f) => f.key.startsWith(`${userId}:`))
      .map(({ id, name, data }) => ({ id, name, data }));
  } catch {
    return [];
  }
}

export async function addFont(userId: string, file: File): Promise<StoredFont> {
  if (file.size > MAX_FONT_BYTES) throw new Error("That font file is larger than 3 MB.");
  if (!/\.(woff2?|ttf|otf)$/i.test(file.name))
    throw new Error("Choose a .woff2, .woff, .ttf or .otf font file.");
  const data = await file.arrayBuffer();
  const id = crypto.randomUUID().slice(0, 8);
  // the browser must be able to read it as a font, or it is refused here rather than failing quietly later
  const probe = new FontFace(`Probe-${id}`, data);
  try {
    await probe.load();
  } catch {
    throw new Error("That file could not be read as a font.");
  }
  const font = { id, name: file.name.replace(/\.[^.]+$/, "").slice(0, 60), data };
  await run("readwrite", (s) => s.put({ key: `${userId}:${id}`, ...font }));
  return font;
}

export async function removeFont(userId: string, id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(`${userId}:${id}`));
}

const registered = new Set<string>();
/** Makes a stored font usable by the page. */
export async function registerFont(f: StoredFont): Promise<string> {
  const family = `UserFont-${f.id}`;
  if (!registered.has(family)) {
    const face = new FontFace(family, f.data);
    await face.load();
    document.fonts.add(face);
    registered.add(family);
  }
  return family;
}

// ---- applying it to the page

function apply(style: TextStyle, customFamily: string | null): void {
  const root = document.documentElement;
  root.style.fontSize = `${style.scale}%`;
  const preset = FAMILIES.find((f) => f.id === style.family);
  const stack = customFamily ? `"${customFamily}", system-ui, sans-serif` : (preset?.stack ?? null);
  if (stack) root.style.setProperty("--app-font", stack);
  else root.style.removeProperty("--app-font");
  const [normal, medium, semibold, bold] = WEIGHTS[style.weight];
  root.style.setProperty("--font-weight-normal", String(normal));
  root.style.setProperty("--font-weight-medium", String(medium));
  root.style.setProperty("--font-weight-semibold", String(semibold));
  root.style.setProperty("--font-weight-bold", String(bold));
}

/** The person's text choice, kept live: it follows changes made in Settings and is applied to the whole page. */
export function useTextStyle(userId: string | undefined): [TextStyle, (next: TextStyle) => void] {
  const subscribe = (fn: () => void) => {
    window.addEventListener(EVENT, fn);
    return () => window.removeEventListener(EVENT, fn);
  };
  const raw = useSyncExternalStore(
    subscribe,
    () => (userId ? (localStorage.getItem(key(userId)) ?? "") : ""),
    () => "",
  );
  const style = parseTextStyle(raw || null);
  const { scale, family, weight } = style;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const now = { scale, family, weight };
    if (!family.startsWith("custom:")) {
      apply(now, null);
      return;
    }
    apply(now, null);
    void listFonts(userId).then(async (all) => {
      const f = all.find((x) => `custom:${x.id}` === family);
      if (!f || cancelled) return;
      try {
        const name = await registerFont(f);
        if (!cancelled) apply(now, name);
      } catch {
        /* the file will not load: the standard style stays */
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId, scale, family, weight]);
  return [style, (next) => userId && saveTextStyle(userId, { ...next, scale: clampScale(next.scale) })];
}
