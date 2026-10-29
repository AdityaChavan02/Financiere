import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { Toaster } from "sonner";
import "./index.css";
import { App } from "./App";
import { TooltipProvider } from "./components/ui/menu";
import { ApiError } from "./lib/api";
import { readyLanguage } from "./lib/i18n";
import { restoreCache, startPersisting } from "./lib/persist";
import { startEarly } from "./lib/prefetch";
import { SimpleModeProvider } from "./lib/simple-mode";
import { ThemeProvider, useTheme } from "./lib/theme";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

/** Toasts follow the theme and are announced politely (they never steal focus). */
function ThemedToaster() {
  const { resolved } = useTheme();
  return <Toaster theme={resolved} position="bottom-right" closeButton toastOptions={{ duration: 4500 }} />;
}

// last session's data back first, then the sign-in check, the screen's code and its data all start together
await Promise.all([restoreCache(queryClient), readyLanguage()]);
startPersisting(queryClient);
startEarly(queryClient);

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <SimpleModeProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <BrowserRouter>
              <App />
            </BrowserRouter>
            <ThemedToaster />
          </TooltipProvider>
        </QueryClientProvider>
      </SimpleModeProvider>
    </ThemeProvider>
  </StrictMode>,
);
