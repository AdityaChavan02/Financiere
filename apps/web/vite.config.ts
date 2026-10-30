import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      // onnxruntime-web names its runtime files inside its own code, so the build emits a second copy of each into assets/, but the
      // reader points the runtime at the copies in public/ort (see src/lib/ocr/ort-config.ts) and never asks for these: 23 MB saved
      name: "drop-unused-ort-wasm",
      generateBundle(_options, bundle) {
        for (const name of Object.keys(bundle)) if (/^assets\/ort-wasm.*\.wasm$/.test(name)) delete bundle[name];
      },
    },
  ],
  // changes with every build, so saved screen data from an older build is never shown to a newer one
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // isolated, so the reader can use several threads (the same headers nginx sends in production)
  preview: {
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
  },
  server: {
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
    port: 5173,
    proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:3201", changeOrigin: false } },
  },
  build: {
    target: "es2022",
    // off in the shipped build: a source map would let anyone reconstruct the original TypeScript from the
    // browser's devtools. Nothing here is harder to debug without one; use `vite dev` for that.
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        // one request for all the icons instead of one tiny file per icon, and small shared pieces folded together:
        // each file costs the browser a request, a parse and a module link, which added up to more than the code itself
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules\/(react|react-dom|react-router|scheduler)\//.test(id)) return "react";
          if (id.includes("lucide-react")) return "icons";
          if (id.includes("@radix-ui")) return "radix";
          return undefined;
        },
        experimentalMinChunkSize: 20_000,
      },
    },
  },
  test: {
    exclude: ["e2e/**", "node_modules/**", "dist/**"],
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    globals: false,
  },
});
