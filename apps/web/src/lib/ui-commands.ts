/**
 * What an assistant reply can ask the screen to do: open a page, switch theme or language, turn voice or simple mode on or
 * off, open Help. The server only sends commands from this fixed list, and this file checks again before doing anything, so
 * a command is never a way to reach an address or run code. It never changes money: only pages open.
 */
import { setLanguage } from "./i18n";
import { setVoiceEnabled } from "./voice";

export const OPEN_HELP_EVENT = "financiere:open-help";

const SCREENS = new Set([
  "/",
  "/transactions",
  "/import",
  "/accounts",
  "/bills",
  "/plan",
  "/investments",
  "/reports",
  "/categories",
  "/insights",
  "/settings",
  "/board",
  "/alerts",
  "/people",
  "/properties",
  "/holdings",
  "/policies",
  "/documents",
  "/business",
  "/rules",
  "/organise",
  "/assistant",
]);
const LANGUAGES = new Set([
  "en",
  "hi",
  "mr",
  "bn",
  "te",
  "ta",
  "gu",
  "kn",
  "ml",
  "or",
  "pa",
  "as",
  "ur",
  "kok",
  "ne",
]);

export type UiCommand =
  | { type: "navigate"; to: string }
  | { type: "theme"; value: "light" | "dark" }
  | { type: "language"; code: string }
  | { type: "voice"; enabled: boolean }
  | { type: "simpleMode"; enabled: boolean }
  | { type: "help"; section?: "guides" | "write" };

export interface UiHandlers {
  navigate: (to: string) => void;
  setTheme: (choice: "light" | "dark") => void;
  setSimple: (on: boolean) => void;
}

/** Runs one command if it passes the checks; true when it ran. */
function run(c: UiCommand, h: UiHandlers): boolean {
  switch (c?.type) {
    case "navigate":
      if (typeof c.to !== "string" || !SCREENS.has(c.to)) return false;
      h.navigate(c.to);
      return true;
    case "theme":
      if (c.value !== "light" && c.value !== "dark") return false;
      h.setTheme(c.value);
      return true;
    case "language":
      if (!LANGUAGES.has(c.code)) return false;
      setLanguage(c.code);
      return true;
    case "voice":
      if (typeof c.enabled !== "boolean") return false;
      setVoiceEnabled(c.enabled);
      return true;
    case "simpleMode":
      if (typeof c.enabled !== "boolean") return false;
      h.setSimple(c.enabled);
      return true;
    case "help":
      window.dispatchEvent(new CustomEvent(OPEN_HELP_EVENT, { detail: { section: c.section } }));
      return true;
    default:
      return false;
  }
}

/** Runs each command that passes the checks; anything else is ignored. Returns how many ran. */
export function runUiCommands(commands: UiCommand[] | undefined, h: UiHandlers): number {
  let ran = 0;
  for (const c of commands ?? []) if (run(c, h)) ran++;
  return ran;
}
