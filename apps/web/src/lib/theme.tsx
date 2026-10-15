import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { applyTheme, DEFAULT_THEME_ID, THEME_KEY, themeById } from "./themes";

export type ThemeChoice = "light" | "dark" | "system";
const KEY = "financer.theme";

interface ThemeContextValue {
  choice: ThemeChoice;
  /** What is actually shown right now. */
  resolved: "light" | "dark";
  setChoice: (c: ThemeChoice) => void;
  /** Which colour theme (Financer, Nord, Catppuccin ...). Independent of light/dark. */
  themeId: string;
  setThemeId: (id: string) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "system" ? v : "system";
  } catch {
    return "system"; // storage can be blocked (private mode); the app must still work
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(read);
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  const [themeId, setThemeIdState] = useState<string>(() => {
    try {
      return localStorage.getItem(THEME_KEY) || DEFAULT_THEME_ID;
    } catch {
      return DEFAULT_THEME_ID;
    }
  });

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystemDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const resolved: "light" | "dark" = choice === "system" ? (systemDark ? "dark" : "light") : choice;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolved === "dark");
    document.documentElement.style.colorScheme = resolved;
    applyTheme(themeById(themeId), resolved === "dark");
  }, [resolved, themeId]);

  const setThemeId = useCallback((id: string) => setThemeIdState(themeById(id).id), []);

  const setChoice = useCallback((c: ThemeChoice) => {
    setChoiceState(c);
    try {
      localStorage.setItem(KEY, c);
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo(
    () => ({ choice, resolved, setChoice, themeId, setThemeId }),
    [choice, resolved, setChoice, themeId, setThemeId],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
