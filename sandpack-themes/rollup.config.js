/* eslint-disable @typescript-eslint/no-var-requires */
const typescript = require("@rollup/plugin-typescript");

const pkg = require("./package.json");

const configBase = {
  input: "src/index.ts",
  output: [
    {
      file: pkg.main,
      exports: "named",
      format: "cjs",
      inlineDynamicImports: true,
      interop: "auto",
    },
    {
      file: pkg.module,
      exports: "named",
      format: "es",
      inlineDynamicImports: true,
    },
  ],

  plugins: [
    typescript({
      tsconfig: "./tsconfig.json",
      // Declarations come from `build:types`; the bundles only need JS.
      compilerOptions: { declaration: false, outDir: "dist" },
    }),
  ],
  external: [...Object.keys(pkg.devDependencies)],
};

module.exports = configBase;
