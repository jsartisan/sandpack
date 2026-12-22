import type { VirtualFS } from "almostnode";
import type * as Esbuild from "esbuild-wasm";
import { exports as resolveExports } from "resolve.exports";

import { requestedVersion } from "./versions";

const EXTENSIONS = ["", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".json"];
const LOADERS: Record<string, Esbuild.Loader> = {
  tsx: "tsx",
  ts: "ts",
  jsx: "jsx",
  js: "jsx",
  mjs: "js",
  cjs: "js",
  json: "json",
  css: "css",
};

/** Without these, `os` would load an unrelated npm package of that name */
const NODE_MODULES = new Set(
  `assert async_hooks buffer child_process cluster console constants crypto
  dgram diagnostics_channel dns domain events fs http http2 https inspector
  module net os path perf_hooks process punycode querystring readline repl
  stream string_decoder sys timers tls trace_events tty url util v8 vm wasi
  worker_threads zlib`.split(/\s+/),
);

/** Modules that route handlers get through `require`, not from a package */
const isRuntimeModule = (specifier: string, runtimeModules: string[]) =>
  specifier.startsWith("node:") ||
  NODE_MODULES.has(specifier.split("/")[0]) ||
  runtimeModules.includes(specifier);

/** Packages that only mark which side a file runs on */
const MARKER_PACKAGES = ["server-only", "client-only"];

const dirname = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

const join = (directory: string, path: string) =>
  decodeURIComponent(
    new URL(encodeURI(path), `file://${encodeURI(directory)}/`).pathname,
  );

const splitSpecifier = (specifier: string) => {
  const [, name, subpath] = /^((?:@[^/]+\/)?[^/]+)(.*)$/.exec(specifier) ?? [];
  return { name: name ?? specifier, subpath: subpath ?? "" };
};

type Aliases = Array<{ prefix: string; target: string }>;

/** `paths` from tsconfig.json or jsconfig.json, such as `@/*` to `./src/*` */
const readAliases = (vfs: VirtualFS): Aliases => {
  const config = ["/tsconfig.json", "/jsconfig.json"].find((path) =>
    vfs.existsSync(path),
  );
  if (!config) return [];

  try {
    const { compilerOptions = {} } = JSON.parse(
      vfs.readFileSync(config, "utf8"),
    );
    const base = join("/", compilerOptions.baseUrl ?? ".");
    return Object.entries<string[]>(compilerOptions.paths ?? {}).map(
      ([alias, [target]]) => ({
        prefix: alias.replace(/\*$/, ""),
        target: join(base, target.replace(/\*$/, "")),
      }),
    );
  } catch {
    // almostnode ignores a tsconfig it can't parse too
    return [];
  }
};

export interface BundleOptions {
  vfs: VirtualFS;
  /** Code of a module that imports what to bundle by absolute path */
  entry: string;
  /** What the bundle is for: code a route handler runs, or a page's CSS */
  output: "server" | "css";
  /** Bare specifiers the server provides at run time */
  runtimeModules?: string[];
  /** Path the preview is served under, for assets that CSS refers to */
  urlPrefix: string;
}

const projectPlugin = ({
  vfs,
  output,
  runtimeModules = [],
  urlPrefix,
}: BundleOptions): Esbuild.Plugin => {
  const aliases = readAliases(vfs);

  const isFile = (path: string) =>
    vfs.existsSync(path) && !vfs.statSync(path).isDirectory();

  const findFile = (path: string): string | undefined =>
    [path, `${path}/index`]
      .flatMap((base) => EXTENSIONS.map((extension) => base + extension))
      .find(isFile);

  const findInNodeModules = (
    specifier: string,
    fromDirectory: string,
    conditions: string[],
  ): string | undefined => {
    const { name, subpath } = splitSpecifier(specifier);

    for (let directory = fromDirectory; ; directory = dirname(directory)) {
      const root = join(directory, `node_modules/${name}`);
      if (isFile(`${root}/package.json`)) {
        const manifest = JSON.parse(
          vfs.readFileSync(`${root}/package.json`, "utf8"),
        );
        if (manifest.exports) {
          const matches = resolveExports(manifest, specifier, { conditions });
          return matches?.map((match) => join(root, match)).find(isFile);
        }
        const main = conditions.includes("style")
          ? (manifest.style ?? "index.css")
          : (manifest.module ?? manifest.main ?? "index");
        return findFile(subpath ? root + subpath : join(root, main));
      }
      if (directory === "/") return undefined;
    }
  };

  return {
    name: "sandpack-project",
    setup(build) {
      build.onResolve({ filter: /.*/, namespace: "http" }, (args) => {
        const url = new URL(args.path, args.importer).href;
        return args.kind === "url-token"
          ? { path: url, external: true }
          : { path: url, namespace: "http" };
      });

      build.onResolve({ filter: /.*/ }, (args) => {
        if (/^(https?:|data:|#)/.test(args.path)) {
          return { path: args.path, external: true };
        }

        const fromDirectory =
          args.namespace === "project" ? dirname(args.importer) : "/";
        const alias = aliases.find(({ prefix }) =>
          args.path.startsWith(prefix),
        );
        const path = alias
          ? join(alias.target, args.path.slice(alias.prefix.length))
          : /^[./]/.test(args.path)
            ? join(fromDirectory, args.path)
            : undefined;

        if (args.kind === "url-token") {
          return {
            path: urlPrefix + (path ?? join(fromDirectory, args.path)),
            external: true,
          };
        }

        // CSS allows `@import "base.css"` for a file next to the importer
        const file =
          (path && findFile(path)) ||
          (args.kind === "import-rule" &&
            findFile(join(fromDirectory, args.path)));
        if (file) return { path: file, namespace: "project" };
        // Reports a missing file for server code. A page's own import reports
        // it for CSS.
        if (path && !alias) return output === "css" ? { external: true } : null;

        const isCss = args.kind === "import-rule" || args.path.endsWith(".css");
        if (output === "css" && !isCss) return { external: true };
        if (isCss && splitSpecifier(args.path).name === "tailwindcss") {
          return { external: true };
        }
        if (MARKER_PACKAGES.includes(args.path)) {
          return { path: args.path, namespace: "marker" };
        }
        if (isRuntimeModule(args.path, runtimeModules)) {
          return { external: true };
        }

        const installed = findInNodeModules(
          args.path,
          fromDirectory,
          isCss ? ["style"] : ["node", "module"],
        );
        if (installed) return { path: installed, namespace: "project" };

        const { name, subpath } = splitSpecifier(args.path);
        const [importingPackage] =
          /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(fromDirectory) ?? [];
        const version =
          (importingPackage &&
            requestedVersion(vfs, name, `${importingPackage}/package.json`)) ??
          requestedVersion(vfs, name) ??
          "latest";
        return {
          path: `https://esm.sh/${name}@${version}${subpath}?target=es2022`,
          namespace: "http",
        };
      });

      build.onLoad({ filter: /.*/, namespace: "marker" }, () => ({
        contents: "",
      }));

      build.onLoad({ filter: /.*/, namespace: "project" }, ({ path }) => {
        const extension = path.slice(path.lastIndexOf(".") + 1);
        const isCssModule = path.endsWith(".module.css");
        return {
          contents: vfs.readFileSync(path),
          loader:
            isCssModule || (output === "server" && extension === "css")
              ? "empty"
              : (LOADERS[extension] ?? "empty"),
        };
      });

      build.onLoad({ filter: /.*/, namespace: "http" }, async ({ path }) => {
        const response = await fetch(path);
        if (!response.ok) {
          return { errors: [{ text: `${response.status} from ${path}` }] };
        }
        const type = response.headers.get("content-type") ?? "";
        return {
          contents: await response.text(),
          loader: type.includes("css")
            ? "css"
            : type.includes("json")
              ? "json"
              : "js",
        };
      });
    },
  };
};

/** Bundles files from the project, the way Next.js does before it runs them */
export const bundle = async (
  esbuild: typeof Esbuild,
  options: BundleOptions,
): Promise<string> => {
  const { outputFiles } = await esbuild.build({
    stdin: { contents: options.entry, loader: "js" },
    bundle: true,
    write: false,
    outdir: "/",
    charset: "utf8",
    jsx: "automatic",
    logLevel: "silent",
    target: "esnext",
    format: options.output === "server" ? "cjs" : "esm",
    platform: "neutral",
    define: { "import.meta.url": '"file:///index.js"' },
    plugins: [projectPlugin(options)],
  });

  const extension = options.output === "server" ? ".js" : ".css";
  const file = outputFiles.find(({ path }) => path.endsWith(extension));
  return file ? new TextDecoder().decode(file.contents) : "";
};
