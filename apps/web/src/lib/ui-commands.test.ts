import { describe, expect, it, vi } from "vitest";
import { OPEN_HELP_EVENT, runUiCommands } from "./ui-commands";

const handlers = () => ({ navigate: vi.fn(), setTheme: vi.fn(), setSimple: vi.fn() });

describe("commands from the assistant", () => {
  it("opens only the fixed list of pages, never an address", () => {
    const h = handlers();
    const ran = runUiCommands(
      [
        { type: "navigate", to: "/bills" },
        { type: "navigate", to: "https://evil.example" },
        { type: "navigate", to: "/api/auth/logout" },
        { type: "navigate", to: "javascript:alert(1)" },
      ],
      h,
    );
    expect(ran).toBe(1);
    expect(h.navigate).toHaveBeenCalledTimes(1);
    expect(h.navigate).toHaveBeenCalledWith("/bills");
  });

  it("switches theme and simple mode, and ignores values it does not know", () => {
    const h = handlers();
    runUiCommands(
      [
        { type: "theme", value: "dark" },
        { type: "theme", value: "purple" as never },
        { type: "simpleMode", enabled: true },
        { type: "simpleMode", enabled: "yes" as never },
      ],
      h,
    );
    expect(h.setTheme).toHaveBeenCalledTimes(1);
    expect(h.setTheme).toHaveBeenCalledWith("dark");
    expect(h.setSimple).toHaveBeenCalledTimes(1);
    expect(h.setSimple).toHaveBeenCalledWith(true);
  });

  it("changes the language only to one the screens are shown in", async () => {
    const h = handlers();
    expect(runUiCommands([{ type: "language", code: "hi" }], h)).toBe(1);
    await vi.waitFor(() => expect(document.documentElement.lang).toBe("hi"));
    expect(runUiCommands([{ type: "language", code: "xx" }], h)).toBe(0);
    expect(document.documentElement.lang).toBe("hi");
    runUiCommands([{ type: "language", code: "en" }], h);
    await vi.waitFor(() => expect(document.documentElement.lang).toBe("en"));
  });

  it("opens Help, on the part asked for, through an event the shell listens for", () => {
    const seen: unknown[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(OPEN_HELP_EVENT, on);
    runUiCommands([{ type: "help", section: "write" }], handlers());
    window.removeEventListener(OPEN_HELP_EVENT, on);
    expect(seen).toEqual([{ section: "write" }]);
  });

  it("ignores a command of a kind it does not have, and an empty list", () => {
    const h = handlers();
    expect(runUiCommands([{ type: "eval", code: "1" } as never], h)).toBe(0);
    expect(runUiCommands(undefined, h)).toBe(0);
    expect(runUiCommands([], h)).toBe(0);
  });
});
