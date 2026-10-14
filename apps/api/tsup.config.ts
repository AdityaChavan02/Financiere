import { defineConfig } from "tsup";

// One self-contained bundle: the workspace package @financer/core is inlined; npm packages stay external.
export default defineConfig({
  entry: ["src/server.ts", "src/migrate-cli.ts", "src/migrate-sure-cli.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
  noExternal: ["@financer/core"],
});
