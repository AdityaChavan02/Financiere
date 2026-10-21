export const SETTINGS_SECTIONS = [
  ["profile", "Profile"],
  ["household", "Household"],
  ["privacy", "Privacy and AI"],
  ["assistant", "Assistant"],
  ["appearance", "Appearance"],
  ["words", "Your words"],
  ["security", "Security"],
  ["family", "People"],
  ["shortcuts", "Shortcuts"],
  ["backup", "Backup"],
  ["export", "Export"],
] as const;

export const SETTINGS_SEARCH_TERMS: Record<(typeof SETTINGS_SECTIONS)[number][0], string> = {
  profile: "name email role currency account details",
  household: "members roles permissions shared visibility rules",
  privacy: "privacy ai artificial intelligence model data consent local assistant embeddings vector store",
  assistant: "assistant Warren name tone personality behavior memory preferences",
  appearance: "theme color colour palette light dark system device",
  words: "terminology labels pots targets language names",
  security: "password passkey two factor authentication 2fa recovery codes",
  family: "people members invites roles",
  shortcuts: "keyboard key bindings hotkeys reconfigure record search shortcuts",
  backup: "download restore archive passphrase files",
  export: "excel csv qif transactions accounts categories data",
};
