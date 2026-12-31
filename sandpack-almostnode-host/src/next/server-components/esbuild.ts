import type * as esbuildWasm from "esbuild-wasm";

type Esbuild = typeof esbuildWasm;

declare global {
  interface Window {
    /** almostnode's dev servers look for a loaded esbuild here */
    __esbuild?: Esbuild;
    __esbuildInitPromise?: Promise<void>;
  }
}

/** The version almostnode 0.2.14 loads, so that both share one copy */
const ESBUILD_URL = "https://unpkg.com/esbuild-wasm@0.20.0";

export const loadEsbuild = async (): Promise<Esbuild> => {
  if (!window.__esbuild) {
    window.__esbuildInitPromise ??= (async () => {
      const esbuild: Esbuild = await import(
        /* @vite-ignore */ `${ESBUILD_URL}/esm/browser.min.js`
      );
      await esbuild.initialize({ wasmURL: `${ESBUILD_URL}/esbuild.wasm` });
      window.__esbuild = esbuild;
    })();
    try {
      await window.__esbuildInitPromise;
    } catch (error) {
      window.__esbuildInitPromise = undefined;
      throw error;
    }
  }
  return window.__esbuild!;
};
