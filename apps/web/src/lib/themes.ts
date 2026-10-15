/**
 * Whole-product themes. A theme is a complete palette for light AND dark; choosing one re-colours every
 * surface, the brand accent, the charts and the whiteboard, live, with no reload.
 *
 * "Default" is the built-in colour theme and overrides nothing: it IS the tokens in index.css. The others are
 * well-known open colour schemes (Catppuccin, Nord, Tokyo Night, ...) used from their published specs.
 * Every pair that carries text is checked for WCAG AA by `pnpm --filter @financer/web test` (themes.test.ts);
 * a theme that fails is nudged at load by `ensureContrast`, never shipped unreadable.
 *
 * Applied with CSSOM (`style.setProperty`), so it also works under a strict style-src.
 */

export interface ThemePalette {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  popover?: string;
  popoverForeground?: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive?: string;
  destructiveForeground?: string;
  border: string;
  input: string;
  inputBackground: string;
  ring: string;
  /** 5-6 categorical chart colours. */
  chart?: string[];
}

export interface AppTheme {
  id: string;
  name: string;
  blurb: string;
  builtInDefault?: boolean;
  light: ThemePalette;
  dark: ThemePalette;
}

/** The default look: warm paper, ink buttons, one emerald accent for growth, trust and focus. */
const FINANCER: AppTheme = {
  id: "financer",
  name: "Default",
  blurb: "Warm paper, ink and one emerald accent. The default.",
  builtInDefault: true,
  light: {
    background: "#f7f7f4",
    foreground: "#171715",
    card: "#ffffff",
    cardForeground: "#171715",
    primary: "#171715",
    primaryForeground: "#ffffff",
    secondary: "#efefeb",
    secondaryForeground: "#171715",
    muted: "#efefeb",
    mutedForeground: "#5a5a54",
    accent: "#ecece7",
    accentForeground: "#171715",
    border: "#e3e3dd",
    input: "#c4c4bc",
    inputBackground: "#ffffff",
    ring: "#0b7a57",
    chart: ["#0b7a57", "#2f5fd0", "#b36a00", "#b3305f", "#6a45c9", "#0b7f94"],
  },
  dark: {
    background: "#10110f",
    foreground: "#ecece7",
    card: "#181916",
    cardForeground: "#ecece7",
    primary: "#ecece7",
    primaryForeground: "#10110f",
    secondary: "#20211d",
    secondaryForeground: "#ecece7",
    muted: "#20211d",
    mutedForeground: "#a5a59c",
    accent: "#262722",
    accentForeground: "#ecece7",
    border: "#2b2c27",
    input: "#464740",
    inputBackground: "#181916",
    ring: "#3ecb97",
    chart: ["#3ecb97", "#7ea2ff", "#f0b44d", "#f07aa6", "#a58cf5", "#4cc9e0"],
  },
};

const OPEN_PALETTES: AppTheme[] = [
  {
    id: "catppuccin",
    name: "Catppuccin",
    blurb: "Soft pastels. Latte and Mocha.",
    light: {
      background: "#eff1f5",
      foreground: "#4c4f69",
      card: "#ffffff",
      cardForeground: "#4c4f69",
      popover: "#e6e9ef",
      primary: "#8839ef",
      primaryForeground: "#ffffff",
      secondary: "#e6e9ef",
      secondaryForeground: "#4c4f69",
      muted: "#dce0e8",
      mutedForeground: "#6c6f85",
      accent: "#dce0e8",
      accentForeground: "#4c4f69",
      destructive: "#d20f39",
      destructiveForeground: "#ffffff",
      border: "#bcc0cc",
      input: "#bcc0cc",
      inputBackground: "#ffffff",
      ring: "#8839ef",
      chart: ["#8839ef", "#1e66f5", "#179299", "#40a02b", "#fe640b", "#d20f39"],
    },
    dark: {
      background: "#1e1e2e",
      foreground: "#cdd6f4",
      card: "#313244",
      cardForeground: "#cdd6f4",
      popover: "#292c3c",
      primary: "#cba6f7",
      primaryForeground: "#1e1e2e",
      secondary: "#313244",
      secondaryForeground: "#cdd6f4",
      muted: "#45475a",
      mutedForeground: "#a6adc8",
      accent: "#45475a",
      accentForeground: "#cdd6f4",
      destructive: "#f38ba8",
      destructiveForeground: "#1e1e2e",
      border: "#45475a",
      input: "#45475a",
      inputBackground: "#313244",
      ring: "#cba6f7",
      chart: ["#cba6f7", "#89b4fa", "#94e2d5", "#a6e3a1", "#fab387", "#f38ba8"],
    },
  },
  {
    id: "nord",
    name: "Nord",
    blurb: "Arctic blue-greys. Polar Night and Snow Storm.",
    light: {
      background: "#eceff4",
      foreground: "#2e3440",
      card: "#ffffff",
      cardForeground: "#2e3440",
      primary: "#5e81ac",
      primaryForeground: "#ffffff",
      secondary: "#e5e9f0",
      secondaryForeground: "#2e3440",
      muted: "#e5e9f0",
      mutedForeground: "#4c566a",
      accent: "#d8dee9",
      accentForeground: "#2e3440",
      destructive: "#bf616a",
      destructiveForeground: "#ffffff",
      border: "#d8dee9",
      input: "#d8dee9",
      inputBackground: "#ffffff",
      ring: "#5e81ac",
      chart: ["#5e81ac", "#81a1c1", "#88c0d0", "#a3be8c", "#ebcb8b", "#b48ead"],
    },
    dark: {
      background: "#2e3440",
      foreground: "#eceff4",
      card: "#3b4252",
      cardForeground: "#eceff4",
      primary: "#88c0d0",
      primaryForeground: "#2e3440",
      secondary: "#434c5e",
      secondaryForeground: "#eceff4",
      muted: "#434c5e",
      mutedForeground: "#d8dee9",
      accent: "#5e81ac",
      accentForeground: "#eceff4",
      destructive: "#bf616a",
      destructiveForeground: "#2e3440",
      border: "#4c566a",
      input: "#434c5e",
      inputBackground: "#3b4252",
      ring: "#88c0d0",
      chart: ["#88c0d0", "#81a1c1", "#8fbcbb", "#a3be8c", "#ebcb8b", "#b48ead"],
    },
  },
  {
    id: "rose-pine",
    name: "Rose Pine",
    blurb: "Muted plum and pine. Dawn and Moon.",
    light: {
      background: "#faf4ed",
      foreground: "#575279",
      card: "#fffaf3",
      cardForeground: "#575279",
      popover: "#f2e9e1",
      primary: "#907aa9",
      primaryForeground: "#ffffff",
      secondary: "#f2e9e1",
      secondaryForeground: "#575279",
      muted: "#f2e9e1",
      mutedForeground: "#797593",
      accent: "#286983",
      accentForeground: "#ffffff",
      destructive: "#b4637a",
      destructiveForeground: "#ffffff",
      border: "#dfdad9",
      input: "#dfdad9",
      inputBackground: "#fffaf3",
      ring: "#907aa9",
      chart: ["#907aa9", "#286983", "#56949f", "#d7827e", "#ea9d34", "#b4637a"],
    },
    dark: {
      background: "#191724",
      foreground: "#e0def4",
      card: "#1f1d2e",
      cardForeground: "#e0def4",
      popover: "#26233a",
      primary: "#c4a7e7",
      primaryForeground: "#191724",
      secondary: "#26233a",
      secondaryForeground: "#e0def4",
      muted: "#26233a",
      mutedForeground: "#908caa",
      accent: "#31748f",
      accentForeground: "#e0def4",
      destructive: "#eb6f92",
      destructiveForeground: "#191724",
      border: "#403d52",
      input: "#26233a",
      inputBackground: "#1f1d2e",
      ring: "#c4a7e7",
      chart: ["#c4a7e7", "#31748f", "#9ccfd8", "#ebbcba", "#f6c177", "#eb6f92"],
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    blurb: "Neon on deep indigo. Day and Night.",
    light: {
      background: "#e1e2e7",
      foreground: "#2c3043",
      card: "#ffffff",
      cardForeground: "#2c3043",
      primary: "#2e7de9",
      primaryForeground: "#ffffff",
      secondary: "#d6d8e0",
      secondaryForeground: "#2c3043",
      muted: "#c9cdda",
      mutedForeground: "#6a6f8c",
      accent: "#d6d8e0",
      accentForeground: "#2c3043",
      destructive: "#f52a65",
      destructiveForeground: "#ffffff",
      border: "#b8bcca",
      input: "#b8bcca",
      inputBackground: "#ffffff",
      ring: "#2e7de9",
      chart: ["#2e7de9", "#9854f1", "#007197", "#587539", "#b15c00", "#f52a65"],
    },
    dark: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      card: "#24283b",
      cardForeground: "#c0caf5",
      primary: "#7aa2f7",
      primaryForeground: "#1a1b26",
      secondary: "#292e42",
      secondaryForeground: "#c0caf5",
      muted: "#292e42",
      mutedForeground: "#a9b1d6",
      accent: "#33467c",
      accentForeground: "#c0caf5",
      destructive: "#f7768e",
      destructiveForeground: "#1a1b26",
      border: "#3b4261",
      input: "#3b4261",
      inputBackground: "#24283b",
      ring: "#7aa2f7",
      chart: ["#7aa2f7", "#bb9af7", "#7dcfff", "#9ece6a", "#ff9e64", "#f7768e"],
    },
  },
  {
    id: "gruvbox",
    name: "Gruvbox",
    blurb: "Warm retro earth tones. Light and dark.",
    light: {
      background: "#fbf1c7",
      foreground: "#3c3836",
      card: "#f9f5d7",
      cardForeground: "#3c3836",
      primary: "#af3a03",
      primaryForeground: "#fbf1c7",
      secondary: "#ebdbb2",
      secondaryForeground: "#3c3836",
      muted: "#ebdbb2",
      mutedForeground: "#7c6f64",
      accent: "#d5c4a1",
      accentForeground: "#3c3836",
      destructive: "#9d0006",
      destructiveForeground: "#fbf1c7",
      border: "#d5c4a1",
      input: "#d5c4a1",
      inputBackground: "#f9f5d7",
      ring: "#af3a03",
      chart: ["#af3a03", "#076678", "#427b58", "#79740e", "#b57614", "#8f3f71"],
    },
    dark: {
      background: "#282828",
      foreground: "#ebdbb2",
      card: "#32302f",
      cardForeground: "#ebdbb2",
      primary: "#fe8019",
      primaryForeground: "#282828",
      secondary: "#3c3836",
      secondaryForeground: "#ebdbb2",
      muted: "#3c3836",
      mutedForeground: "#a89984",
      accent: "#504945",
      accentForeground: "#ebdbb2",
      destructive: "#fb4934",
      destructiveForeground: "#282828",
      border: "#504945",
      input: "#504945",
      inputBackground: "#32302f",
      ring: "#fe8019",
      chart: ["#fe8019", "#83a598", "#8ec07c", "#b8bb26", "#fabd2f", "#d3869b"],
    },
  },
  {
    id: "dracula",
    name: "Dracula",
    blurb: "Vivid purples on charcoal. Alucard and Dracula.",
    light: {
      background: "#f8f8f5",
      foreground: "#1f1f1f",
      card: "#ffffff",
      cardForeground: "#1f1f1f",
      primary: "#644ac9",
      primaryForeground: "#ffffff",
      secondary: "#eeeee6",
      secondaryForeground: "#1f1f1f",
      muted: "#e4e4dd",
      mutedForeground: "#56544b",
      accent: "#e4e4dd",
      accentForeground: "#1f1f1f",
      destructive: "#cb3a2a",
      destructiveForeground: "#ffffff",
      border: "#d4d4cc",
      input: "#d4d4cc",
      inputBackground: "#ffffff",
      ring: "#644ac9",
      chart: ["#644ac9", "#036a96", "#14710a", "#846e15", "#a34d14", "#a3144d"],
    },
    dark: {
      background: "#282a36",
      foreground: "#f8f8f2",
      card: "#343746",
      cardForeground: "#f8f8f2",
      primary: "#bd93f9",
      primaryForeground: "#282a36",
      secondary: "#44475a",
      secondaryForeground: "#f8f8f2",
      muted: "#44475a",
      mutedForeground: "#9aa4c8",
      accent: "#44475a",
      accentForeground: "#f8f8f2",
      destructive: "#ff5555",
      destructiveForeground: "#282a36",
      border: "#4d5066",
      input: "#4d5066",
      inputBackground: "#343746",
      ring: "#bd93f9",
      chart: ["#bd93f9", "#8be9fd", "#50fa7b", "#f1fa8c", "#ffb86c", "#ff79c6"],
    },
  },
  {
    id: "solarized",
    name: "Solarized",
    blurb: "Precision low-glare palette. Light and dark.",
    light: {
      background: "#fdf6e3",
      foreground: "#586e75",
      card: "#fffbf0",
      cardForeground: "#586e75",
      primary: "#268bd2",
      primaryForeground: "#ffffff",
      secondary: "#eee8d5",
      secondaryForeground: "#586e75",
      muted: "#eee8d5",
      mutedForeground: "#657b83",
      accent: "#e6dfc8",
      accentForeground: "#586e75",
      destructive: "#dc322f",
      destructiveForeground: "#ffffff",
      border: "#ddd6c1",
      input: "#ddd6c1",
      inputBackground: "#fffbf0",
      ring: "#268bd2",
      chart: ["#268bd2", "#6c71c4", "#2aa198", "#859900", "#b58900", "#dc322f"],
    },
    dark: {
      background: "#002b36",
      foreground: "#93a1a1",
      card: "#073642",
      cardForeground: "#93a1a1",
      primary: "#268bd2",
      primaryForeground: "#ffffff",
      secondary: "#073642",
      secondaryForeground: "#93a1a1",
      muted: "#0a3f4c",
      mutedForeground: "#839496",
      accent: "#0a3f4c",
      accentForeground: "#93a1a1",
      destructive: "#dc322f",
      destructiveForeground: "#fdf6e3",
      border: "#14505c",
      input: "#14505c",
      inputBackground: "#073642",
      ring: "#268bd2",
      chart: ["#268bd2", "#6c71c4", "#2aa198", "#859900", "#b58900", "#cb4b16"],
    },
  },
  {
    id: "everforest",
    name: "Everforest",
    blurb: "Soft green forest palette. Light and dark.",
    light: {
      background: "#fdf6e3",
      foreground: "#5c6a72",
      card: "#f4f0d9",
      cardForeground: "#5c6a72",
      primary: "#8da101",
      primaryForeground: "#fdf6e3",
      secondary: "#efebd4",
      secondaryForeground: "#5c6a72",
      muted: "#e6e2cc",
      mutedForeground: "#829181",
      accent: "#e6e2cc",
      accentForeground: "#5c6a72",
      destructive: "#f85552",
      destructiveForeground: "#fdf6e3",
      border: "#ddd8be",
      input: "#ddd8be",
      inputBackground: "#f4f0d9",
      ring: "#8da101",
      chart: ["#8da101", "#3a94c5", "#35a77c", "#dfa000", "#f57d26", "#df69ba"],
    },
    dark: {
      background: "#2d353b",
      foreground: "#d3c6aa",
      card: "#343f44",
      cardForeground: "#d3c6aa",
      primary: "#a7c080",
      primaryForeground: "#2d353b",
      secondary: "#3d484d",
      secondaryForeground: "#d3c6aa",
      muted: "#3d484d",
      mutedForeground: "#a6b0a6",
      accent: "#475258",
      accentForeground: "#d3c6aa",
      destructive: "#e67e80",
      destructiveForeground: "#2d353b",
      border: "#475258",
      input: "#475258",
      inputBackground: "#343f44",
      ring: "#a7c080",
      chart: ["#a7c080", "#7fbbb3", "#83c092", "#dbbc7f", "#e69875", "#d699b6"],
    },
  },
  {
    id: "kanagawa",
    name: "Kanagawa",
    blurb: "Inky blues off the Great Wave. Lotus and Wave.",
    light: {
      background: "#f2ecbc",
      foreground: "#545464",
      card: "#faf5df",
      cardForeground: "#545464",
      primary: "#4d699b",
      primaryForeground: "#f2ecbc",
      secondary: "#e5ddb0",
      secondaryForeground: "#545464",
      muted: "#e5ddb0",
      mutedForeground: "#716e61",
      accent: "#e7dba0",
      accentForeground: "#545464",
      destructive: "#c84053",
      destructiveForeground: "#f2ecbc",
      border: "#dcd3a0",
      input: "#dcd3a0",
      inputBackground: "#faf5df",
      ring: "#4d699b",
      chart: ["#4d699b", "#624c83", "#597b75", "#6f894e", "#77713f", "#b35b79"],
    },
    dark: {
      background: "#1f1f28",
      foreground: "#dcd7ba",
      card: "#2a2a37",
      cardForeground: "#dcd7ba",
      primary: "#7e9cd8",
      primaryForeground: "#1f1f28",
      secondary: "#2a2a37",
      secondaryForeground: "#dcd7ba",
      muted: "#363646",
      mutedForeground: "#a5a08a",
      accent: "#363646",
      accentForeground: "#dcd7ba",
      destructive: "#e46876",
      destructiveForeground: "#1f1f28",
      border: "#3c3c4d",
      input: "#3c3c4d",
      inputBackground: "#2a2a37",
      ring: "#7e9cd8",
      chart: ["#7e9cd8", "#957fb8", "#7aa89f", "#98bb6c", "#e6c384", "#d27e99"],
    },
  },
  {
    id: "ayu",
    name: "Ayu",
    blurb: "Bright amber accent on ink. Light and dark.",
    light: {
      background: "#fafafa",
      foreground: "#5c6166",
      card: "#ffffff",
      cardForeground: "#5c6166",
      primary: "#fa8d3e",
      primaryForeground: "#ffffff",
      secondary: "#f0f0f0",
      secondaryForeground: "#5c6166",
      muted: "#ececec",
      mutedForeground: "#787b80",
      accent: "#ececec",
      accentForeground: "#5c6166",
      destructive: "#e65050",
      destructiveForeground: "#ffffff",
      border: "#e0e0e0",
      input: "#e0e0e0",
      inputBackground: "#ffffff",
      ring: "#fa8d3e",
      chart: ["#fa8d3e", "#399ee6", "#4cbf99", "#86b300", "#f2ae49", "#a37acc"],
    },
    dark: {
      background: "#0d1017",
      foreground: "#bfbdb6",
      card: "#131721",
      cardForeground: "#bfbdb6",
      primary: "#e6b450",
      primaryForeground: "#0d1017",
      secondary: "#1c212b",
      secondaryForeground: "#bfbdb6",
      muted: "#1c212b",
      mutedForeground: "#8a9199",
      accent: "#232834",
      accentForeground: "#bfbdb6",
      destructive: "#d95757",
      destructiveForeground: "#0d1017",
      border: "#2a303c",
      input: "#2a303c",
      inputBackground: "#131721",
      ring: "#e6b450",
      chart: ["#e6b450", "#59c2ff", "#95e6cb", "#aad94c", "#ffb454", "#d2a6ff"],
    },
  },
  {
    id: "github",
    name: "GitHub",
    blurb: "The GitHub interface palette. Light and dark.",
    light: {
      background: "#f6f8fa",
      foreground: "#1f2328",
      card: "#ffffff",
      cardForeground: "#1f2328",
      primary: "#0969da",
      primaryForeground: "#ffffff",
      secondary: "#eaeef2",
      secondaryForeground: "#1f2328",
      muted: "#f0f2f5",
      mutedForeground: "#656d76",
      accent: "#eaeef2",
      accentForeground: "#1f2328",
      destructive: "#cf222e",
      destructiveForeground: "#ffffff",
      border: "#d0d7de",
      input: "#d0d7de",
      inputBackground: "#ffffff",
      ring: "#0969da",
      chart: ["#0969da", "#8250df", "#1a7f37", "#9a6700", "#cf222e", "#bf3989"],
    },
    dark: {
      background: "#0d1117",
      foreground: "#e6edf3",
      card: "#161b22",
      cardForeground: "#e6edf3",
      primary: "#2f81f7",
      primaryForeground: "#ffffff",
      secondary: "#21262d",
      secondaryForeground: "#e6edf3",
      muted: "#21262d",
      mutedForeground: "#7d8590",
      accent: "#21262d",
      accentForeground: "#e6edf3",
      destructive: "#f85149",
      destructiveForeground: "#0d1117",
      border: "#30363d",
      input: "#30363d",
      inputBackground: "#161b22",
      ring: "#2f81f7",
      chart: ["#2f81f7", "#a371f7", "#3fb950", "#d29922", "#f85149", "#db61a2"],
    },
  },
  {
    id: "atom-one",
    name: "Atom One",
    blurb: "The classic Atom editor scheme. Light and dark.",
    light: {
      background: "#fafafa",
      foreground: "#383a42",
      card: "#ffffff",
      cardForeground: "#383a42",
      primary: "#4078f2",
      primaryForeground: "#ffffff",
      secondary: "#f0f0f1",
      secondaryForeground: "#383a42",
      muted: "#ebebec",
      mutedForeground: "#696c77",
      accent: "#ebebec",
      accentForeground: "#383a42",
      destructive: "#e45649",
      destructiveForeground: "#ffffff",
      border: "#dcdcdd",
      input: "#dcdcdd",
      inputBackground: "#ffffff",
      ring: "#4078f2",
      chart: ["#4078f2", "#a626a4", "#0184bc", "#50a14f", "#c18401", "#e45649"],
    },
    dark: {
      background: "#282c34",
      foreground: "#abb2bf",
      card: "#2f343e",
      cardForeground: "#abb2bf",
      primary: "#61afef",
      primaryForeground: "#282c34",
      secondary: "#353b45",
      secondaryForeground: "#abb2bf",
      muted: "#353b45",
      mutedForeground: "#8b92a3",
      accent: "#3e4451",
      accentForeground: "#abb2bf",
      destructive: "#e06c75",
      destructiveForeground: "#282c34",
      border: "#3e4451",
      input: "#3e4451",
      inputBackground: "#2f343e",
      ring: "#61afef",
      chart: ["#61afef", "#c678dd", "#56b6c2", "#98c379", "#e5c07b", "#e06c75"],
    },
  },
];

export const THEMES: AppTheme[] = [FINANCER, ...OPEN_PALETTES];

export const DEFAULT_THEME_ID = "financer";
export const THEME_KEY = "financer.theme.id";
export const VARS_KEY = "financer.theme.vars";

export function themeById(id: string | null | undefined): AppTheme {
  return THEMES.find((t) => t.id === id) ?? FINANCER;
}

// ---- contrast ---------------------------------------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
  const n = Number.parseInt(full.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance([r, g, b]: [number, number, number]): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** WCAG contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(hexToRgb(a));
  const lb = luminance(hexToRgb(b));
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `#${[m(ar, br), m(ag, bg), m(ab, bb)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Move `fg` towards black or white until it reads at `min` against every one of `bgs`. */
export function nudge(fg: string, bgs: string | string[], min = 4.5): string {
  const list = Array.isArray(bgs) ? bgs : [bgs];
  const ok = (c: string) => list.every((b) => contrast(c, b) >= min);
  if (ok(fg)) return fg;
  const light = list.reduce((s, b) => s + luminance(hexToRgb(b)), 0) / list.length > 0.5;
  const target = light ? "#000000" : "#ffffff";
  for (let i = 1; i <= 20; i++) {
    const c = mixHex(fg, target, i / 20);
    if (ok(c)) return c;
  }
  return target;
}

/** Text pairs a theme must satisfy; returns a copy with any failing foreground nudged to pass. */
export function ensureContrast(p: ThemePalette): ThemePalette {
  const out = { ...p };
  out.foreground = nudge(out.foreground, [out.background, out.muted]);
  out.cardForeground = nudge(out.cardForeground, out.card);
  // secondary text sits on the page, on cards and on the muted wash
  out.mutedForeground = nudge(out.mutedForeground, [out.background, out.card, out.muted]);
  // button text: whichever of the theme's own colour or black/white reads best
  if (contrast(out.primaryForeground, out.primary) < 4.5) {
    const white = contrast("#ffffff", out.primary);
    const black = contrast("#000000", out.primary);
    out.primaryForeground = white >= black ? "#ffffff" : "#000000";
  }
  if (out.destructive) out.destructive = nudge(out.destructive, out.card);
  out.ring = nudge(out.ring, [out.card, out.background], 3);
  return out;
}

// ---- applying ---------------------------------------------------------------------------------------

/** Status colours: each mode has its own, tuned to read on the theme's card. */
function status(p: ThemePalette, dark: boolean) {
  const success = nudge(dark ? "#34d058" : "#098634", p.card);
  const danger = nudge(p.destructive ?? (dark ? "#ff5a5f" : "#d91f26"), p.card);
  const warning = nudge(dark ? "#fbbf24" : "#92400e", p.card);
  return { success, danger, warning };
}

/** The CSS custom properties for one palette. */
export function paletteVars(raw: ThemePalette, dark: boolean): Record<string, string> {
  const p = ensureContrast(raw);
  const s = status(p, dark);
  const soft = (c: string) => `color-mix(in srgb, ${c} ${dark ? 18 : 12}%, ${p.card})`;
  const chart = p.chart && p.chart.length > 0 ? p.chart : [p.primary, p.accent, p.ring];
  const softHex = mixHex(p.card, p.ring, dark ? 0.2 : 0.12);
  const vars: Record<string, string> = {
    "--background": p.background,
    "--foreground": p.foreground,
    "--card": p.card,
    "--card-foreground": p.cardForeground,
    "--muted": p.muted,
    "--muted-foreground": p.mutedForeground,
    "--border": p.border,
    "--input": p.input,
    "--ring": p.ring,
    "--brand": p.ring,
    "--primary": p.primary,
    "--primary-foreground": p.primaryForeground,
    "--primary-soft": softHex,
    // the brand colour as TEXT: tuned to read on the card, the page, the soft wash and quiet surfaces
    "--primary-text": nudge(p.primary, [p.card, p.background, softHex, p.accent, p.muted]),
    "--accent": p.accent,
    "--accent-foreground": p.accentForeground,
    "--success": s.success,
    "--success-soft": soft(s.success),
    "--success-ink": nudge(s.success, mixHex(p.card, s.success, dark ? 0.18 : 0.12)),
    "--danger-ink": nudge(s.danger, mixHex(p.card, s.danger, dark ? 0.18 : 0.12)),
    "--money-in": s.success,
    "--money-out": s.danger,
    "--danger": s.danger,
    "--danger-soft": soft(s.danger),
    "--warning": s.warning,
    "--warning-soft": soft(s.warning),
  };
  for (let i = 0; i < 8; i++) vars[`--chart-${i + 1}`] = chart[i % chart.length] as string;
  return vars;
}

const TOUCHED = "financerThemeTouched";

/** Write a theme's variables onto <html>; the default theme clears them so index.css shows through. */
export function applyTheme(theme: AppTheme, dark: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const previous = (root.dataset[TOUCHED] ?? "").split(",").filter(Boolean);
  for (const k of previous) root.style.removeProperty(k);
  root.dataset.theme = theme.id;
  if (theme.builtInDefault) {
    delete root.dataset[TOUCHED];
    cacheVars(theme.id, null);
    return;
  }
  const vars = paletteVars(dark ? theme.dark : theme.light, dark);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset[TOUCHED] = Object.keys(vars).join(",");
  cacheVars(theme.id, { light: paletteVars(theme.light, false), dark: paletteVars(theme.dark, true) });
}

/** theme-init.js reads this before first paint so a chosen theme never flashes the default. */
function cacheVars(id: string, vars: { light: Record<string, string>; dark: Record<string, string> } | null) {
  try {
    if (vars) localStorage.setItem(VARS_KEY, JSON.stringify(vars));
    else localStorage.removeItem(VARS_KEY);
    localStorage.setItem(THEME_KEY, id);
  } catch {
    /* storage can be blocked; the theme still applies for this visit */
  }
}
