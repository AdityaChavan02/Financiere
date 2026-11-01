import { defineConfig } from "tsup";

// One self-contained bundle: the workspace package @financer/core is inlined; npm packages stay external.
export default defineConfig({
  // the voice's worker thread is its own file: the server starts it by name
  entry: ["src/server.ts", "src/migrate-cli.ts", "src/tts/kokoro-worker.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
  noExternal: ["@financer/core"],
});
