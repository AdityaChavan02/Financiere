import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

const KEY = "financer.simpleMode";

interface SimpleModeValue {
  /** When on, advanced screens (investments, business books, rules, tags) are tucked away. Nothing is deleted. */
  simple: boolean;
  setSimple: (v: boolean) => void;
}

const Ctx = createContext<SimpleModeValue | null>(null);

export function SimpleModeProvider({ children }: { children: ReactNode }) {
  const [simple, setState] = useState(() => {
    try {
      return localStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  });
  const setSimple = useCallback((v: boolean) => {
    setState(v);
    try {
      localStorage.setItem(KEY, v ? "1" : "0");
    } catch {
      /* it still applies for this visit */
    }
  }, []);
  const value = useMemo(() => ({ simple, setSimple }), [simple, setSimple]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSimpleMode(): SimpleModeValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSimpleMode must be used inside SimpleModeProvider");
  return v;
}
