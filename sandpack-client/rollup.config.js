import commonjs from "@rollup/plugin-commonjs";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import replace from "@rollup/plugin-replace";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";
import { string } from "rollup-plugin-string";

import pkg from "./package.json";

const injectScript = (name, format) => ({
  input: `src/inject-scripts/${name}.ts`,
  output: {
    file: `src/inject-scripts/dist/${name}.js`,
    format,
  },
  plugins: [
    typescript({
      tsconfig: "./tsconfig.json",
      compilerOptions: {
        declaration: false,
        outDir: "src/inject-scripts/dist",
      },
    }),
    // @sinonjs/fake-timers uses Node's `util` only to fake `util.promisify`.
    replace({
      preventAssignment: true,
      delimiters: ["", ""],
      values: { 'require("util").promisify': "undefined" },
    }),
    commonjs(),
    nodeResolve(),
    terser({ compress: { passes: 2 } }),
  ],
  external: [],
});

const configs = [
  injectScript("consoleHook", "es"),
  // "iife" because it runs as a global script, next to the app's own globals.
  injectScript("fakeTimers", "iife"),

  {
    input: {
      index: "src/index.ts",
      "clients/node/index": "src/clients/node/index.ts",
      "clients/runtime/index": "src/clients/runtime/index.ts",
    },
    output: [
      {
        dir: "dist",
        format: "cjs",
      },
      {
        dir: "dist",
        chunkFileNames: "[name]-[hash].mjs",
        entryFileNames: "[name].mjs",
        format: "es",
      },
    ],

    plugins: [
      typescript({ tsconfig: "./tsconfig.json" }),
      string({ include: "**/inject-scripts/dist/*.js" }),
      replace({
        preventAssignment: true,
        values: {
          global: "globalThis",
          "process.env.CODESANDBOX_ENV": `"${process.env.CODESANDBOX_ENV}"`,
        },
      }),
    ],
    external: Object.keys({
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {}),
      ...(pkg.peerDependencies || {}),
    }),
  },
];

export default configs;
