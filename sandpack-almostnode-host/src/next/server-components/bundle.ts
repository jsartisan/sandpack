import type { VirtualFS } from "almostnode";
import type { Loader, OnLoadResult, Plugin } from "esbuild-wasm";

import { loadEsbuild } from "./esbuild";
import {
  dirname,
  isCodeFile,
  resolveFile,
  resolveSubpathImport,
} from "./files";
import { PACKAGES_ROOT, type ServerPackages } from "./packages";
import type { Route } from "./route";

const serverModules = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("./server-modules/*.js", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ).map(([path, source]) => [path.match(/([^/]+)\.js$/)![1], source]),
);

const SERVER_MODULES: Record<string, string> = {
  child_process: "child-process",
  "node:child_process": "child-process",
  fs: "fs",
  "node:fs": "fs",
  "next/cache": "cache",
  "next/dynamic": "dynamic",
  "next/headers": "headers",
  "next/navigation": "navigation",
  "next/server": "server",
};

const NEXT_CLIENT_MODULES = ["next/link", "next/image", "next/script"];

const NODE_BUILTINS = new Set(
  "assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline stream string_decoder timers tls tty url util v8 vm worker_threads zlib".split(
    " ",
  ),
);

const BROWSER_GLOBALS = [
  "window",
  "document",
  "self",
  "location",
  "history",
  "localStorage",
  "sessionStorage",
];

const LOADERS: Record<string, Loader> = {
  ts: "ts",
  mts: "ts",
  cts: "ts",
  tsx: "tsx",
  json: "json",
  txt: "text",
  md: "text",
};

const USE_CLIENT =
  /^(?:\s|;|\/\/.*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/|(["'])(?!use client)[^"'\n]*\1)*(["'])use client\2/;

export const isClientModule = (source: string): boolean =>
  USE_CLIENT.test(source);

export const loaderFor = (path: string): Loader =>
  LOADERS[path.slice(path.lastIndexOf(".") + 1)] ?? "jsx";

export interface BundleContext {
  vfs: VirtualFS;
  packages: ServerPackages;
  aliases: Map<string, string>;
  fileUrl: (path: string) => string;
  packageFileUrl: (path: string) => string;
  packageUrl: (specifier: string) => string;
}

export interface ServerBundle {
  code: string;
  css: string;
  stylesheets: string[];
  files: Set<string>;
}

const withFilePath = (source: string, path: string): string => {
  const values = {
    __filename: path,
    __dirname: dirname(path),
    __importMetaUrl: `file://${path}`,
  };
  const used = Object.entries(values).filter(
    ([name]) =>
      source.includes(name === "__importMetaUrl" ? "import.meta.url" : name) &&
      !new RegExp(`(const|let|var)\\s+${name}\\b`).test(source),
  );
  if (used.length === 0) return source;
  const declarations = used.map(
    ([name, value]) => `${name} = ${JSON.stringify(value)}`,
  );
  return `var ${declarations.join(", ")};${source.replace(/^#!.*/, "")}`;
};

export const exportNames = async (
  { vfs }: Pick<BundleContext, "vfs">,
  path: string,
  seen = new Set<string>(),
): Promise<string[]> => {
  if (seen.has(path)) return [];
  seen.add(path);

  const esbuild = await loadEsbuild();
  const { metafile, outputFiles } = await esbuild.build({
    stdin: {
      contents: vfs.readFileSync(path, "utf8"),
      loader: loaderFor(path),
      sourcefile: path,
    },
    format: "esm",
    jsx: "automatic",
    metafile: true,
    write: false,
    outfile: "/exports.js",
    logLevel: "silent",
  });
  const names = Object.values(metafile.outputs).flatMap(
    (output) => output.exports,
  );
  for (const [, specifier] of outputFiles[0].text.matchAll(
    /^export \* from "(\.[^"]+)"/gm,
  )) {
    const target = resolveFile(vfs, dirname(path), specifier);
    if (target) {
      const inner = await exportNames({ vfs }, target, seen);
      names.push(...inner.filter((name) => name !== "default"));
    }
  }
  return [...new Set(names)];
};

const clientReferences = (url: string, names: string[]): string => {
  const id = JSON.stringify(url);
  if (names.length === 0) {
    // CommonJS. The proxy makes a reference for any name read from it.
    return `const { createClientModuleProxy } = require("react-server-dom-webpack/server.browser");
module.exports = Object.create(createClientModuleProxy(${id}));`;
  }
  const lines = names.map((name, index) => {
    const label = JSON.stringify(name);
    return `const c${index} = registerClientReference(() => {
  throw new Error("Can't call " + ${label} + " from the server, because it is in a client module. It can only be rendered or passed to a Client Component.");
}, ${id}, ${label});
export { c${index} as ${label} };`;
  });
  return [
    'import { registerClientReference } from "react-server-dom-webpack/server.browser";',
    ...lines,
  ].join("\n");
};

const serverPlugin = (
  context: BundleContext,
  entry: string,
  stylesheets: string[],
  files: Set<string>,
): Plugin => ({
  name: "next-server",
  setup(build) {
    const { vfs, packages, aliases } = context;

    const resolveSpecifier = async (
      specifier: string,
      from: string,
      kind: string,
    ): Promise<string> => {
      if (/^[./]/.test(specifier)) {
        const path = resolveFile(vfs, from, specifier);
        if (path) return path;
        throw new Error(`Can't resolve '${specifier}'`);
      }
      if (specifier.startsWith("#")) {
        const found = resolveSubpathImport(vfs, from, specifier, kind);
        if (found) {
          return resolveSpecifier(found.target, found.directory, kind);
        }
      }
      for (const [alias, directory] of aliases) {
        if (!specifier.startsWith(alias)) continue;
        const path = resolveFile(
          vfs,
          "/",
          `${directory}${specifier.slice(alias.length)}`,
        );
        if (path) return path;
      }
      return packages.resolve(from, specifier, kind);
    };

    build.onResolve({ filter: /.*/ }, async (args) => {
      const { path: specifier, pluginData, kind } = args;
      if (kind === "entry-point") return { path: "entry", namespace: "entry" };
      const from = pluginData?.directory ?? "/";
      if (kind === "url-token") {
        const file =
          !/^(\/|#|[a-z]+:)/.test(specifier) &&
          resolveFile(vfs, from, specifier);
        return {
          path: file ? context.fileUrl(file) : specifier,
          external: true,
        };
      }

      const serverModule =
        SERVER_MODULES[specifier] ??
        specifier.match(/^sandpack-next\/(.+)$/)?.[1];
      const isOwnImport =
        args.namespace === "next" && args.importer === serverModule;
      if (serverModule && !isOwnImport) {
        return { path: serverModule, namespace: "next" };
      }
      const builtin = specifier.replace(/^node:/, "").split("/")[0];
      if (specifier.startsWith("node:") || NODE_BUILTINS.has(builtin)) {
        return { path: specifier, external: true };
      }
      if (specifier === "server-only" || specifier === "client-only") {
        return { path: "empty", namespace: "empty" };
      }
      if (specifier === "next") return { path: "empty", namespace: "empty" };

      if (specifier.startsWith("next/font/")) {
        const path = specifier.slice("next/".length);
        return { path, namespace: "font", pluginData: { from } };
      }
      if (NEXT_CLIENT_MODULES.includes(specifier)) {
        return { path: specifier, namespace: "next-client" };
      }
      if (specifier.startsWith("next/")) {
        const text = `'${specifier}' isn't available in this preview yet`;
        return { errors: [{ text }] };
      }

      try {
        const path = await resolveSpecifier(specifier, from, kind);
        if (
          isCodeFile(path) &&
          isClientModule(vfs.readFileSync(path, "utf8"))
        ) {
          const inPackage = path.includes("/node_modules/");
          const url = !inPackage
            ? context.fileUrl(path)
            : /^[./#]/.test(specifier)
              ? context.packageFileUrl(path)
              : context.packageUrl(specifier);
          return { path, namespace: "client", pluginData: { url } };
        }
        return {
          path,
          namespace: "server",
          sideEffects: true,
          pluginData: { from },
        };
      } catch (error) {
        // Packages try optional dependencies this way, and catch the failure
        if (kind === "require-call") return { path: specifier, external: true };
        return { errors: [{ text: (error as Error).message }] };
      }
    });

    build.onLoad({ filter: /.*/, namespace: "entry" }, () => ({
      contents: entry,
      pluginData: { directory: "/" },
    }));
    build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({
      contents: "",
    }));
    build.onLoad({ filter: /.*/, namespace: "next" }, ({ path }) => ({
      contents: serverModules[path],
      pluginData: { directory: PACKAGES_ROOT },
    }));
    build.onLoad({ filter: /.*/, namespace: "next-client" }, ({ path }) => ({
      contents: clientReferences(
        context.fileUrl(`/_next/shims/${path.slice("next/".length)}.js`),
        ["default"],
      ),
      pluginData: { directory: PACKAGES_ROOT },
    }));

    build.onLoad(
      { filter: /.*/, namespace: "font" },
      ({ path, pluginData }) => {
        if (path === "font/google") {
          return {
            contents: `module.exports = require("sandpack-next/fonts").googleFonts;`,
          };
        }
        const from = JSON.stringify(pluginData.from);
        const id = pluginData.from.replace(/\W+/g, "_");
        const base = JSON.stringify(context.fileUrl(""));
        return {
          contents: `import { createLocalFont } from "sandpack-next/fonts";
export default createLocalFont(${JSON.stringify(id)}, (path) =>
  ${base} + new URL(path, "file://" + ${from} + "/").pathname);`,
        };
      },
    );

    build.onLoad(
      { filter: /.*/, namespace: "client" },
      async ({ path, pluginData }) => {
        files.add(path);
        return {
          contents: clientReferences(
            pluginData.url,
            await exportNames(context, path),
          ),
          pluginData: { directory: PACKAGES_ROOT },
        };
      },
    );

    build.onLoad(
      { filter: /.*/, namespace: "server" },
      ({ path }): OnLoadResult => {
        files.add(path);
        const directory = dirname(path);
        if (path.endsWith(".module.css")) {
          return {
            contents: vfs.readFileSync(path, "utf8"),
            loader: "local-css",
            pluginData: { directory },
          };
        }
        if (/\.(css|scss|sass)$/.test(path)) {
          stylesheets.push(path);
          return { contents: "" };
        }
        if (/\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i.test(path)) {
          const src = JSON.stringify(context.fileUrl(path));
          return { contents: `export default { src: ${src} };` };
        }
        const source = vfs.readFileSync(path, "utf8");
        return {
          contents: isCodeFile(path) ? withFilePath(source, path) : source,
          loader: loaderFor(path),
          pluginData: { directory },
        };
      },
    );
  },
});

const createEntry = (route: Route): string => {
  const imports: string[] = [];
  const load = (path: string): string => {
    imports.push(
      `import * as m${imports.length} from ${JSON.stringify(path)};`,
    );
    return `m${imports.length - 1}`;
  };
  const segments = route.segments.map(
    (segment) =>
      `{ ${Object.entries(segment)
        .map(([name, path]) => `${JSON.stringify(name)}: ${load(path)}`)
        .join(", ")} }`,
  );
  const page = route.page ? load(route.page) : "undefined";

  return `${imports.join("\n")}
import { render } from "sandpack-next/render";
const route = { segments: [${segments.join(", ")}], page: ${page} };
export const handle = (request) => render(route, request);`;
};

const bundleServer = async (
  context: BundleContext,
  entry: string,
): Promise<ServerBundle> => {
  const stylesheets: string[] = [];
  const files = new Set<string>();
  const esbuild = await loadEsbuild();

  const { outputFiles } = await esbuild.build({
    entryPoints: ["entry"],
    bundle: true,
    write: false,
    outfile: "/server.js",
    format: "cjs",
    platform: "neutral",
    target: "es2022",
    supported: { "dynamic-import": false },
    jsx: "automatic",
    banner: {
      js: `var ${BROWSER_GLOBALS.join(", ")};
var __webpack_require__ = () => {}; // Read on load, for server actions
`,
    },
    define: {
      "process.env.NODE_ENV": '"development"',
      "import.meta.url": "__importMetaUrl",
    },
    logLevel: "silent",
    plugins: [serverPlugin(context, entry, stylesheets, files)],
  });

  const output = (extension: string) =>
    outputFiles.find(({ path }) => path.endsWith(extension))?.text ?? "";
  return { code: output(".js"), css: output(".css"), stylesheets, files };
};

export const bundleRoute = (
  context: BundleContext,
  route: Route,
): Promise<ServerBundle> => bundleServer(context, createEntry(route));

export const bundleScript = (
  context: BundleContext,
  path: string,
): Promise<ServerBundle> =>
  bundleServer(context, `import ${JSON.stringify(path)};`);

/**
 * Points a browser module's imports at the exact URL of each file. The same
 * file under two URLs would load twice, and React contexts would not match.
 */
export const canonicalizeImports = async (
  code: string,
  loader: Loader,
  toUrl: (specifier: string) => string,
): Promise<string> => {
  const esbuild = await loadEsbuild();
  const { outputFiles } = await esbuild.build({
    stdin: { contents: code, loader },
    bundle: true,
    write: false,
    format: "esm",
    target: "esnext",
    treeShaking: false,
    jsx: "automatic",
    sourcemap: "inline",
    define: { "process.env.NODE_ENV": '"development"' },
    logLevel: "silent",
    plugins: [
      {
        name: "canonical-imports",
        setup(build) {
          build.onResolve({ filter: /.*/ }, ({ path }) => ({
            path: toUrl(path),
            external: true,
          }));
        },
      },
    ],
  });
  return outputFiles[0].text;
};
