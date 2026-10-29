import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Download, FileUp, LogOut, Moon, Plus, Search, Sparkles, Sun } from "lucide-react";
import { useNavigate } from "react-router";
import { download } from "@/lib/api";
import { NAV } from "@/lib/nav";
import { useSimpleMode } from "@/lib/simple-mode";
import { useTheme } from "@/lib/theme";

import { trl } from "@/lib/i18n";
/**
 * The searchable action palette (Ctrl/Cmd+Shift+K): jump to any page, add things, switch theme, export.
 * It is a real dialog (focus trap, Escape, labelled) and fully keyboard operable.
 */
export function CommandPalette({
  open,
  onOpenChange,
  onLogout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const { simple } = useSimpleMode();
  const { setChoice, resolved } = useTheme();
  const run = (fn: () => void) => () => {
    onOpenChange(false);
    fn();
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 animate-fade-in" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-card shadow-pop animate-pop-in"
        >
          <DialogPrimitive.Title className="sr-only">{trl("Quick actions")}</DialogPrimitive.Title>
          <Command label={trl("Quick actions")} loop>
            <div className="flex items-center gap-2 border-b border-border px-4">
              <Search className="size-4 text-muted-foreground" aria-hidden="true" />
              <Command.Input
                placeholder={trl("Type a command or page name…")}
                className="min-h-12 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground"
              />
            </div>
            <Command.List className="max-h-80 overflow-y-auto p-2">
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                {trl("Nothing matches that.")}
              </Command.Empty>
              <Command.Group
                heading="Go to"
                className="text-xs font-medium text-muted-foreground [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5"
              >
                {NAV.filter((n) => !(simple && n.advanced)).map((n) => (
                  <Item key={n.to} onSelect={run(() => navigate(n.to))}>
                    <n.icon className="size-4" aria-hidden="true" />
                    {n.label}
                  </Item>
                ))}
              </Command.Group>
              <Command.Group
                heading="Do"
                className="text-xs font-medium text-muted-foreground [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5"
              >
                <Item onSelect={run(() => navigate("/transactions?new=1"))}>
                  <Plus className="size-4" aria-hidden="true" /> Add a transaction{" "}
                  <kbd className="ml-auto rounded border border-border px-1.5 py-0.5 text-xs">Ctrl N</kbd>
                </Item>
                <Item onSelect={run(() => navigate("/import"))}>
                  <FileUp className="size-4" aria-hidden="true" /> Import a statement{" "}
                  <kbd className="ml-auto rounded border border-border px-1.5 py-0.5 text-xs">Ctrl I</kbd>
                </Item>
                <Item onSelect={run(() => navigate("/scan"))}>
                  <FileUp className="size-4" aria-hidden="true" /> Scan or photograph a document{" "}
                  <kbd className="ml-auto rounded border border-border px-1.5 py-0.5 text-xs">Ctrl Alt I</kbd>
                </Item>
                <Item onSelect={run(() => navigate("/assistant"))}>
                  <Sparkles className="size-4" aria-hidden="true" /> Open assistant{" "}
                  <kbd className="ml-auto rounded border border-border px-1.5 py-0.5 text-xs">
                    Ctrl Shift A
                  </kbd>
                </Item>
                <Item
                  onSelect={run(
                    () => void download("/api/export/transactions.csv", "financer-transactions.csv"),
                  )}
                >
                  <Download className="size-4" aria-hidden="true" /> Export transactions (CSV)
                </Item>
                <Item onSelect={run(() => setChoice(resolved === "dark" ? "light" : "dark"))}>
                  {resolved === "dark" ? (
                    <Sun className="size-4" aria-hidden="true" />
                  ) : (
                    <Moon className="size-4" aria-hidden="true" />
                  )}
                  Switch to {resolved === "dark" ? "light" : "dark"} mode
                </Item>
                <Item onSelect={run(onLogout)}>
                  <LogOut className="size-4" aria-hidden="true" /> Sign out
                </Item>
              </Command.Group>
            </Command.List>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Item({ children, onSelect }: { children: React.ReactNode; onSelect: () => void }) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 text-sm aria-selected:bg-accent sm:min-h-9"
    >
      {children}
    </Command.Item>
  );
}
