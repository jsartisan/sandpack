import { defineConfig } from "tsup";

import tsconfig from "./tsconfig.json";

export default defineConfig({
  name: "codesandbox-theme-docs",
  entry: ["src/index.tsx"],
  format: "esm",
  // tsup's declaration build injects `baseUrl`, which the TypeScript 6 API
  // it runs on reports as deprecated.
  dts: { compilerOptions: { ignoreDeprecations: "6.0" } },
  outExtension: () => ({ js: ".js" }),
  target: tsconfig.compilerOptions.target,
});
