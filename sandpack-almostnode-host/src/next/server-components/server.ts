import {
  stream,
  type NextDevServer,
  type ResponseData,
  type Runtime,
  type VirtualFS,
} from "almostnode";

import { bundle as bundleFiles } from "../bundle";
import { createNextServer } from "../create-next-server";
import {
  adaptTailwindCss,
  injectTailwind,
  removeGlobalCssLinks,
} from "../styles";
import { majorVersion, requestedVersion } from "../versions";

import {
  bundleRoute,
  canonicalizeImports,
  exportNames,
  loaderFor,
  type BundleContext,
  type ServerBundle,
} from "./bundle";
import clientRuntime from "./client-runtime.js?raw";
import { loadEsbuild } from "./esbuild";
import { dirname, isCodeFile, resolveFile } from "./files";
import { ServerPackages } from "./packages";
import { createRoute, type Route } from "./route";
import { NodeScripts } from "./scripts";

const ENDPOINT = "/_next/server-components";
const RENDERER_CLIENT = "react-server-dom-webpack/client.browser";

/** almostnode writes these URLs into the modules it serves */
const PINNED_REACT =
  /^https:\/\/esm\.sh\/(react|react-dom)@[^/?&]+(?:[?&]dev|&external=react)*(\/[\w-]+)?(?:[?&]dev|&external=react)*$/;

type Headers = Record<string, string>;

interface RenderResult {
  body: Uint8Array;
  status: number;
  redirectTo?: string;
}

const respond = (
  statusCode: number,
  contentType: string,
  body: string | Uint8Array,
  headers: Headers = {},
): ResponseData => ({
  statusCode,
  statusMessage: statusCode === 200 ? "OK" : "",
  headers: {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    ...headers,
  },
  body: stream.Buffer.from(body as string),
});

const javascript = (code: string) =>
  respond(200, "application/javascript; charset=utf-8", code);

const decoder = new TextDecoder();

/** The body can be plain bytes, which `toString` lists as numbers */
const textOf = ({ body }: ResponseData): string => decoder.decode(body);

const isHtml = (response: ResponseData): boolean =>
  /^text\/html/.test(response.headers["Content-Type"] ?? "");

/**
 * Runs a project's app router pages as React Server Components inside
 * almostnode's Node, so they can use `node:fs`, async components and
 * `generateMetadata`.
 *
 * almostnode's NextDevServer sends pages to the browser instead. It still
 * serves everything else here: client components, API routes, public files
 * and the pages router. The bracketed properties are private to it, which is
 * safe because the almostnode version is pinned.
 */
export class NextServer {
  private vfs: VirtualFS;
  private runtime: Runtime;
  private port: number;
  private inner: NextDevServer;
  private packages: ServerPackages;
  private scripts: NodeScripts;
  private importMap: Record<string, string> = {};
  private hmrTarget?: Window;
  private bundles = new Map<string, Promise<ServerBundle>>();
  /** The exports of each project file the browser has loaded as a module */
  private browserFiles = new Map<string, string[]>();
  private browserImportFailed = false;
  private renderCount = 0;
  private serverFiles = new Set<string>();

  constructor(vfs: VirtualFS, runtime: Runtime, port: number) {
    this.vfs = vfs;
    this.runtime = runtime;
    this.port = port;
    this.packages = new ServerPackages(vfs);
    this.scripts = new NodeScripts(vfs);
    Object.assign(globalThis, { __sandpackRunScript: this.scripts.run });
    this.inner = createNextServer(vfs, port);
    this.inner["options"].additionalImportMap = this.importMap;
  }

  getPort(): number {
    return this.port;
  }

  setHMRTarget(target: Window): void {
    this.hmrTarget = target;
    if (!this.usesAppRouter) this.inner.setHMRTarget(target);
  }

  start(): void {
    this.inner.start();
    if (this.usesAppRouter) {
      this.packages.installReact().catch(() => undefined);
    }
  }

  stop(): void {
    this.inner.stop();
  }

  private get usesAppRouter(): boolean {
    return this.inner["useAppRouter"];
  }

  private get appDir(): string {
    return this.inner["appDir"];
  }

  private get prefix(): string {
    return `/__virtual__/${this.port}`;
  }

  async fileChanged(path: string): Promise<void> {
    if (!this.usesAppRouter) return;
    this.bundles.clear();
    this.scripts.fileChanged(path);

    const send = (type: string) =>
      this.hmrTarget?.postMessage(
        { channel: "next-hmr", type, path, timestamp: Date.now() },
        "*",
      );
    const inBrowser = this.browserFiles.has(path);
    if (this.browserImportFailed) {
      send("full-reload");
    } else if (!inBrowser) {
      send("server-update");
    } else if (await this.canUpdateInPlace(path)) {
      send("update");
      if (this.serverFiles.has(path)) send("server-update");
    } else {
      send("full-reload");
    }
  }

  /**
   * An update loads the file a second time, next to the copy that other
   * modules hold. That works for components, which React Refresh swaps, but
   * a second copy of a context or a helper would not match the first.
   */
  private async canUpdateInPlace(path: string): Promise<boolean> {
    if (!/\.[jt]sx$/.test(path) || !this.vfs.existsSync(path)) return false;
    const names = await this.exportNames(path);
    return (
      names.length > 0 &&
      names.every((name) => name === "default" || /^[A-Z]/.test(name)) &&
      names.join() === this.browserFiles.get(path)?.join()
    );
  }

  /** None when the file has a syntax error */
  private exportNames(path: string): Promise<string[]> {
    return exportNames({ vfs: this.vfs }, path).catch(() => []);
  }

  async handleRequest(
    method: string,
    url: string,
    headers: Headers,
    body?: ResponseData["body"],
  ): Promise<ResponseData> {
    if (!this.usesAppRouter) {
      return this.inner.handleRequest(method, url, headers, body);
    }

    const { pathname, searchParams } = new URL(url, "http://localhost");
    const path = this.stripPrefix(decodeURI(pathname));
    if (path === `${ENDPOINT}/client.js`) return javascript(clientRuntime);
    if (path === `${ENDPOINT}/render`) {
      return this.renderPage(searchParams.get("url") ?? "/", headers);
    }
    if (path.startsWith(`${ENDPOINT}/package/`)) {
      return this.servePackageFile(path.slice(`${ENDPOINT}/package`.length));
    }

    const response = await this.inner.handleRequest(method, url, headers, body);
    // almostnode serves .js files as they are
    const isPlainScript =
      isCodeFile(path) && !isHtml(response) && this.vfs.existsSync(path);
    if (response.headers["X-Transformed"] || isPlainScript) {
      try {
        return await this.serveModule(path, response);
      } catch {
        // The browser reports the syntax error
        this.browserImportFailed = true;
        return response;
      }
    }
    if (response.statusCode >= 400 && isCodeFile(path)) {
      this.browserImportFailed = true;
    }
    const isPage = textOf(response).includes('<div id="__next">');
    if (isHtml(response) && (isPage || response.statusCode === 404)) {
      return this.serveDocument(path, response.statusCode);
    }
    return response;
  }

  private stripPrefix(path: string): string {
    return path.startsWith(this.prefix)
      ? path.slice(this.prefix.length) || "/"
      : path;
  }

  private stripBasePath(path: string): string {
    const basePath: string = this.inner["basePath"];
    return basePath && `${path}/`.startsWith(`${basePath}/`)
      ? path.slice(basePath.length) || "/"
      : path;
  }

  private async serveDocument(
    path: string,
    statusCode: number,
  ): Promise<ResponseData> {
    const version = await this.packages.installReact();
    const cdn = "https://esm.sh";
    Object.assign(this.importMap, {
      react: `${cdn}/react@${version}?dev`,
      "react/": `${cdn}/react@${version}&dev/`,
      "react-dom": `${cdn}/react-dom@${version}?dev&external=react`,
      "react-dom/": `${cdn}/react-dom@${version}&dev&external=react/`,
      "react-dom/client": `${cdn}/react-dom@${version}/client?dev&external=react`,
      [RENDERER_CLIENT]: `${cdn}/${RENDERER_CLIENT.replace("/", `@${version}/`)}?dev&external=react,react-dom`,
    });

    const html: string = await this.inner["generateAppRouterHtml"](
      { page: "", layouts: [], params: {} },
      path,
    );
    const tailwind = requestedVersion(this.vfs, "tailwindcss");
    const head = injectTailwind(
      // The rendered page brings its own CSS
      removeGlobalCssLinks(html.slice(0, html.indexOf("<body>"))),
      this.vfs,
      tailwind !== undefined && (majorVersion(tailwind) ?? 4) >= 4,
    );
    this.browserImportFailed = false;
    return respond(
      statusCode,
      "text/html; charset=utf-8",
      `${head}<body>
  <script>
    const modules = {};
    window.__webpack_require__ = (id) => modules[id];
    window.__webpack_get_script_filename__ = (url) => url;
    window.__webpack_chunk_load__ = async (url) => {
      modules[url] = { ...(await import(url)), __esModule: true };
    };
  </script>
  <script type="module" src="${this.prefix}${ENDPOINT}/client.js"></script>
</body>
</html>`,
    );
  }

  private async renderPage(
    pageUrl: string,
    headers: Headers,
  ): Promise<ResponseData> {
    try {
      const { pathname, searchParams } = new URL(pageUrl, "http://localhost");
      const route = await this.matchRoute(this.stripBasePath(pathname));
      const search: Record<string, string | string[]> = {};
      for (const name of new Set(searchParams.keys())) {
        const values = searchParams.getAll(name);
        search[name] = values.length > 1 ? values : values[0];
      }

      const result = await this.renderRoute(route, {
        pathname,
        params: route.params,
        searchParams: search,
        headers,
        clientRuntimeUrl: `${this.prefix}${ENDPOINT}/client.js`,
      });
      return respond(
        result.status,
        "text/x-component",
        result.body,
        result.redirectTo ? { "x-redirect-to": result.redirectTo } : {},
      );
    } catch (error) {
      console.error(error);
      return respond(500, "text/plain; charset=utf-8", String(error));
    }
  }

  private async matchRoute(pathname: string): Promise<Route> {
    const response = await this.inner.handleRequest(
      "GET",
      `/_next/route-info?pathname=${encodeURIComponent(decodeURI(pathname))}`,
      {},
    );
    const { page, params } = JSON.parse(textOf(response));
    return createRoute(this.vfs, this.appDir, page, params);
  }

  private async renderRoute(
    route: Route,
    request: object,
  ): Promise<RenderResult> {
    for (;;) {
      let result: RenderResult | undefined;
      try {
        const { handle, bundle } = await this.loadRoute(route);
        result = await handle({
          ...request,
          id: ++this.renderCount,
          stylesheet: adaptTailwindCss(await this.bundleCss(bundle)),
          moduleCss: bundle.css,
        });
      } catch (error) {
        if (!this.scripts.hasPending) throw error;
      }
      if (result && !this.scripts.hasPending) return result;
      await this.scripts.prepare(this.bundleContext());
    }
  }

  private async bundleCss({ stylesheets }: ServerBundle): Promise<string> {
    return bundleFiles(await loadEsbuild(), {
      vfs: this.vfs,
      entry: stylesheets
        .map((path) => `import ${JSON.stringify(path)};`)
        .join("\n"),
      output: "css",
      urlPrefix: this.prefix,
    });
  }

  private async loadRoute(route: Route): Promise<{
    handle: (request: object) => Promise<RenderResult>;
    bundle: ServerBundle;
  }> {
    await this.packages.installReact();

    const key = route.page ?? "404";
    let pending = this.bundles.get(key);
    if (!pending) {
      pending = bundleRoute(this.bundleContext(), route);
      this.bundles.set(key, pending);
    }
    const bundle = await pending.catch((error) => {
      this.bundles.delete(key);
      throw error;
    });
    bundle.files.forEach((file) => this.serverFiles.add(file));

    // The .cjs extension keeps almostnode from transforming it again
    const file = "/.next/server/page.cjs";
    this.vfs.mkdirSync(dirname(file), { recursive: true });
    const { exports } = this.runtime.execute(bundle.code, file);
    return {
      handle: (
        exports as { handle: (request: object) => Promise<RenderResult> }
      ).handle,
      bundle,
    };
  }

  private bundleContext(): BundleContext {
    return {
      vfs: this.vfs,
      packages: this.packages,
      aliases: this.inner["pathAliases"],
      fileUrl: (path) =>
        this.prefix +
        // Files in the public folder are served from the root
        (path.startsWith("/public/") ? path.slice("/public".length) : path),
      packageFileUrl: (path) => `${this.prefix}${ENDPOINT}/package${path}`,
      packageUrl: (specifier) => this.packageUrl(specifier),
    };
  }

  private packageUrl(specifier: string): string {
    const code: string = this.inner["redirectNpmImports"](
      `import ${JSON.stringify(specifier)};`,
    );
    const url = code.match(/["'](.+)["']/)?.[1] ?? specifier;
    return url.startsWith("/_npm/") ? this.prefix + url : url;
  }

  /** The page's import map supplies React */
  private browserUrl(specifier: string): string {
    return this.packageUrl(specifier).replace(PINNED_REACT, "$1$2");
  }

  private async serveModule(
    path: string,
    response: ResponseData,
  ): Promise<ResponseData> {
    const file = resolveFile(this.vfs, "/", path.replace(/^\/_next\/app/, ""));
    if (!file) return response;
    this.browserFiles.set(file, await this.exportNames(file));

    const code = await canonicalizeImports(
      textOf(response),
      "js",
      (specifier) => {
        const react = specifier.match(PINNED_REACT);
        if (react) return react[1] + (react[2] ?? "");
        if (specifier.startsWith("/_npm/")) return this.prefix + specifier;
        if (!/^[./]/.test(specifier)) return this.browserUrl(specifier);
        const target = resolveFile(
          this.vfs,
          dirname(file),
          this.stripPrefix(specifier),
        );
        if (!target) this.browserImportFailed = true;
        return target ? this.prefix + target : specifier;
      },
    );
    return javascript(code);
  }

  private async servePackageFile(path: string): Promise<ResponseData> {
    const source = this.vfs.readFileSync(path, "utf8");
    if (!/^\s*(import|export)\b/m.test(source)) {
      const message = `${path} is a CommonJS client component, which this preview can't load`;
      return javascript(`throw new Error(${JSON.stringify(message)});`);
    }
    const code = await canonicalizeImports(
      source,
      loaderFor(path),
      (specifier) => {
        if (!specifier.startsWith(".")) {
          return this.browserUrl(specifier);
        }
        const target = resolveFile(this.vfs, dirname(path), specifier);
        return target
          ? `${this.prefix}${ENDPOINT}/package${target}`
          : specifier;
      },
    );
    return javascript(code);
  }
}
