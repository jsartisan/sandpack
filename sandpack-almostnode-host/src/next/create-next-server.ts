import {
  NextDevServer,
  assert,
  createFsShim,
  type ResponseData,
  type VirtualFS,
} from "almostnode";
import type * as Esbuild from "esbuild-wasm";

import { bundle } from "./bundle";
import { ImageResponse } from "./image-response";
import {
  findMetadataRoute,
  serializeMetadata,
  type MetadataRoute,
} from "./metadata";
import { injectStyles } from "./styles";
import { withRequestedReact } from "./versions";

/** Private methods of almostnode's NextDevServer that this file relies on */
interface NextDevServerInternals {
  transformApiHandler(code: string, filename: string): Promise<string>;
  handleAppRouteHandler(
    method: string,
    pathname: string,
    headers: Record<string, string>,
    body: undefined,
    routeFile: string,
  ): Promise<ResponseData>;
}

const METADATA_MODULE = "sandpack/metadata";
const ROUTE_MODULE = "sandpack/route";

type RouteHandler = (request: Request, context: object) => unknown;

/** Values of the `[name]` and `[...name]` segments in a route file's path */
const routeParams = (
  routeFile: string,
  pathname: string,
): Record<string, string | string[]> => {
  const values = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const params: Record<string, string | string[]> = {};
  const segments = routeFile
    .split("/")
    .slice(1, -1)
    .filter((segment) => !/^\(.+\)$/.test(segment));

  segments.forEach((segment, index) => {
    const [, catchAll, name] = /^\[{1,2}(\.{3})?([^\]]+)\]/.exec(segment) ?? [];
    if (!name) return;
    if (!catchAll) params[name] = values[index];
    else if (index < values.length) params[name] = values.slice(index);
  });
  return params;
};

/**
 * Makes up for gaps in how almostnode calls a route handler. It passes no
 * params and no `nextUrl`, and it reads the response with `text()`, which corrupts images. It
 * gives the result to `Buffer.from`, so `text()` can return bytes.
 */
const adaptRouteHandler =
  (handler: RouteHandler, routeFile: string) => async (request: Request) => {
    const nextUrl = new URL(request.url);
    const params = routeParams(routeFile, nextUrl.pathname);
    Object.assign(request, { nextUrl });
    const response = await handler(request, {
      params: Promise.resolve(params),
    });
    if (response instanceof Response) {
      Object.assign(response, {
        text: async () => new Uint8Array(await response.arrayBuffer()),
      });
    }
    return response;
  };

const decoder = new TextDecoder();
const encoder = new TextEncoder();

const contentType = (response: ResponseData): string =>
  Object.entries(response.headers).find(
    ([name]) => name.toLowerCase() === "content-type",
  )?.[1] ?? "";

const withBody = (response: ResponseData, text: string): ResponseData => ({
  ...response,
  headers: Object.fromEntries(
    Object.entries(response.headers).filter(
      ([name]) => name.toLowerCase() !== "content-length",
    ),
  ),
  body: encoder.encode(text) as ResponseData["body"],
});

const findDirectory = (vfs: VirtualFS, name: string): string =>
  !vfs.existsSync(`/${name}`) && vfs.existsSync(`/src/${name}`)
    ? `/src/${name}`
    : `/${name}`;

/**
 * almostnode's stand-in for `next dev`, plus what it lacks: `src/`
 * directories, the project's own React and Tailwind versions, imports in
 * route handlers, `next/og`, and sitemap, robots and manifest files.
 */
export const createNextServer = (
  vfs: VirtualFS,
  port: number,
): NextDevServer => {
  const appDir = findDirectory(vfs, "app");
  const pagesDir = findDirectory(vfs, "pages");
  const urlPrefix = `/__virtual__/${port}`;

  const fs = createFsShim(vfs);
  const apiModules: Record<string, unknown> = {
    fs,
    "fs/promises": fs.promises,
    assert,
    "next/og": { ImageResponse },
    [METADATA_MODULE]: { serializeMetadata },
    [ROUTE_MODULE]: { adaptRouteHandler },
  };
  // almostnode provides these to every route handler
  const runtimeModules = [
    ...Object.keys(apiModules),
    ..."https http path url querystring util events stream buffer crypto".split(
      " ",
    ),
  ];

  const server = new NextDevServer(vfs, { port, appDir, pagesDir, apiModules });
  const internals = server as unknown as NextDevServerInternals;
  const metadataRoutes = new Map<string, MetadataRoute>();

  const transform = internals.transformApiHandler.bind(server);
  const loadEsbuild = async (): Promise<typeof Esbuild> => {
    const scope = window as { __esbuild?: typeof Esbuild };
    // almostnode loads esbuild when it first transforms a file
    if (!scope.__esbuild) await transform("", "/index.js");
    if (!scope.__esbuild) throw new Error("esbuild failed to load");
    return scope.__esbuild;
  };

  internals.transformApiHandler = async (_code, filename) => {
    const file = JSON.stringify(filename);
    const metadata = metadataRoutes.get(filename);
    const isAppRoute = filename.startsWith(`${appDir}/`);
    const entry = metadata
      ? `import generate from ${file};
import { serializeMetadata } from "${METADATA_MODULE}";
export const GET = async () => new Response(
  serializeMetadata(${JSON.stringify(metadata.kind)}, await generate()),
  { headers: { "content-type": ${JSON.stringify(metadata.type)} } },
);`
      : !isAppRoute
        ? `module.exports = require(${file});`
        : `const route = require(${file});
const { adaptRouteHandler } = require("${ROUTE_MODULE}");
for (const name of Object.keys(route)) {
  if (typeof route[name] === "function") {
    exports[name] = adaptRouteHandler(route[name], ${JSON.stringify(filename.slice(appDir.length))});
  }
}`;

    return bundle(await loadEsbuild(), {
      vfs,
      entry,
      output: "server",
      runtimeModules,
      urlPrefix,
    });
  };

  const handleRequest = server.handleRequest.bind(server);

  const collectCss = async (pathname: string): Promise<string> => {
    const info = await handleRequest(
      "GET",
      `/_next/route-info?pathname=${encodeURIComponent(pathname)}`,
      {},
    );
    const route = JSON.parse(decoder.decode(info.body));
    const files: string[] = route.found
      ? [...route.layouts, route.page]
      : ["tsx", "jsx", "ts", "js"]
          .map((extension) => `${pagesDir}/_app.${extension}`)
          .filter((path) => vfs.existsSync(path));

    return bundle(await loadEsbuild(), {
      vfs,
      entry: files.map((file) => `import ${JSON.stringify(file)};`).join("\n"),
      output: "css",
      urlPrefix,
    });
  };

  server.handleRequest = async (method, url, headers, body) => {
    const pathname =
      new URL(url, "http://localhost").pathname.replace(
        /^\/__virtual__\/\d+/,
        "",
      ) || "/";

    const metadata = findMetadataRoute(vfs, appDir, pathname);
    if (metadata) {
      metadataRoutes.set(metadata.file, metadata);
      return internals.handleAppRouteHandler(
        method,
        pathname,
        headers,
        undefined,
        metadata.file,
      );
    }

    const response = await handleRequest(method, url, headers, body);
    const type = contentType(response);

    if (type.includes("javascript")) {
      return withBody(
        response,
        withRequestedReact(decoder.decode(response.body), vfs),
      );
    }
    if (type.includes("text/html")) {
      const css = await collectCss(pathname).catch((error: unknown) => {
        console.error("[sandpack-almostnode-host] CSS failed", error);
        return "";
      });
      const html = withRequestedReact(decoder.decode(response.body), vfs);
      return withBody(response, injectStyles(html, css, vfs));
    }
    return response;
  };

  const setHMRTarget = server.setHMRTarget.bind(server);
  server.setHMRTarget = (target) => {
    // almostnode updates only these directories in place. CSS is part of the
    // page's HTML, and other files can hold more than components.
    const updatesInPlace = (path: string) =>
      !path.endsWith(".css") &&
      [appDir, pagesDir, "/public"].some((directory) =>
        path.startsWith(`${directory}/`),
      );

    setHMRTarget({
      postMessage: (update: { path: string }) => {
        if (updatesInPlace(update.path)) target.postMessage(update, "*");
      },
    } as Window);

    const reload = (path: string) => {
      if (updatesInPlace(path)) return;
      target.postMessage({ type: "full-reload", channel: "next-hmr" }, "*");
    };
    vfs.on("change", reload);

    const stop = server.stop.bind(server);
    server.stop = () => {
      vfs.off("change", reload);
      stop();
    };
  };

  return server;
};
