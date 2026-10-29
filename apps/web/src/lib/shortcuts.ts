import { NAV } from "./nav";

export type ShortcutCommand =
  | "search"
  | "palette"
  | "assistant"
  | "add-transaction"
  | "import"
  | "scan"
  | "sidebar"
  | "voice"
  | "navigate";

export interface ShortcutDefinition {
  id: string;
  label: string;
  detail: string;
  defaultKeys: string;
  command: ShortcutCommand;
  path?: string;
  keywords: string;
}

const KEY = "financer.shortcuts.v1";

export const SHORTCUTS: ShortcutDefinition[] = [
  {
    id: "search",
    label: "Search everything",
    detail: "Focus the main search",
    defaultKeys: "Ctrl+K",
    command: "search",
    keywords: "find global search",
  },
  {
    id: "palette",
    label: "Quick actions",
    detail: "Open the command palette",
    defaultKeys: "Ctrl+Shift+K",
    command: "palette",
    keywords: "commands pages actions",
  },
  {
    id: "assistant",
    label: "Assistant",
    detail: "Open or close the assistant",
    defaultKeys: "Ctrl+Shift+A",
    command: "assistant",
    keywords: "chat ai",
  },
  {
    id: "add-transaction",
    label: "Add a transaction",
    detail: "Open a new transaction form",
    defaultKeys: "Ctrl+N",
    command: "add-transaction",
    keywords: "money in money out",
  },
  {
    id: "import",
    label: "Import",
    detail: "Import a statement or file",
    defaultKeys: "Ctrl+I",
    command: "import",
    keywords: "statement upload",
  },
  {
    id: "scan",
    label: "Scan or take a photo",
    detail: "Open OCR capture",
    defaultKeys: "Ctrl+Alt+I",
    command: "scan",
    keywords: "camera ocr receipt",
  },
  {
    id: "voice",
    label: "Ask by voice or typing",
    detail: "Open the voice pill. On some Windows setups Ctrl+Space switches the input language: choose another key here if so",
    defaultKeys: "Ctrl+Space",
    command: "voice",
    keywords: "microphone speak talk ask warren",
  },
  {
    id: "sidebar",
    label: "Collapse sidebar",
    detail: "Show or hide the main navigation",
    defaultKeys: "Ctrl+B",
    command: "sidebar",
    keywords: "navigation menu",
  },
  ...NAV.map((item) => ({
    id: `page:${item.to}`,
    label: `Open ${item.label}`,
    detail: `Go to ${item.group}`,
    defaultKeys: "",
    command: "navigate" as const,
    path: item.to,
    keywords: `${item.label} ${item.group} page navigation`,
  })),
];

export function getShortcutBindings(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      SHORTCUTS.map((item) => [
        item.id,
        typeof saved[item.id] === "string" ? (saved[item.id] as string) : item.defaultKeys,
      ]),
    );
  } catch {
    return Object.fromEntries(SHORTCUTS.map((item) => [item.id, item.defaultKeys]));
  }
}

export function saveShortcutBinding(id: string, keys: string): void {
  const bindings = getShortcutBindings();
  bindings[id] = keys;
  try {
    localStorage.setItem(KEY, JSON.stringify(bindings));
  } catch {
    // The shortcut remains usable for this session only if browser storage is unavailable.
  }
  window.dispatchEvent(new Event("financer:shortcuts-changed"));
}

export function resetShortcutBindings(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Defaults remain available even when storage is blocked.
  }
  window.dispatchEvent(new Event("financer:shortcuts-changed"));
}

export function shortcutForEvent(event: KeyboardEvent): string | null {
  if (!(event.ctrlKey || event.metaKey || event.altKey)) return null;
  const parts = [
    event.ctrlKey ? "Ctrl" : "",
    event.metaKey ? "Meta" : "",
    event.altKey ? "Alt" : "",
    event.shiftKey ? "Shift" : "",
  ];
  const key = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (["CONTROL", "META", "ALT", "SHIFT"].includes(key.toUpperCase())) return null;
  return [...parts.filter(Boolean), key].join("+");
}
