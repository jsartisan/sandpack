import { readFileSync } from "node:fs";

import { getServiceWorkerContent } from "almostnode/next";
import { defineConfig, type Plugin } from "vite";

/**
 * almostnode routes preview requests through its service worker, which
 * must be served from the root of the host page's origin. sw-prelude.js
 * runs first to fix how it routes absolute paths.
 */
const serviceWorker = (): Plugin => {
  const source = () =>
    readFileSync(new URL("./sw-prelude.js", import.meta.url), "utf8") +
    getServiceWorkerContent();

  return {
    name: "almostnode-service-worker",
    configureServer(server) {
      server.middlewares.use("/__sw__.js", (_req, res) => {
        res.setHeader("Content-Type", "application/javascript");
        res.end(source());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "__sw__.js", source: source() });
    },
  };
};

export default defineConfig({
  plugins: [serviceWorker()],
  build: { target: "es2022" },
  worker: { format: "es" },
});
