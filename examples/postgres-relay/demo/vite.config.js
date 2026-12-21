import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Use this fork's sandpack-react build when it exists (run `yarn build` at the
// repo root first); otherwise fall back to the published package.
const forkBuild = fileURLToPath(
  new URL("../../../sandpack-react/dist/index.mjs", import.meta.url)
);
const useFork = existsSync(forkBuild);
console.log(
  `[postgres-relay demo] sandpack-react from ${useFork ? "this fork" : "npm"}`
);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: useFork ? { "@codesandbox/sandpack-react": forkBuild } : {},
    dedupe: ["react", "react-dom"],
  },
});
