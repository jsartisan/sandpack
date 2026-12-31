import { Fragment, Suspense, createElement as h } from "react";
import {
  registerClientReference,
  renderToReadableStream,
} from "react-server-dom-webpack/server.browser";
import { NOT_FOUND_DIGEST, REDIRECT_DIGEST } from "next/navigation";
import { fontCss } from "sandpack-next/fonts";
import { metadataElements, resolveMetadata } from "sandpack-next/metadata";
import { setRequest } from "sandpack-next/request";

const clientModules = new Proxy(
  {},
  {
    get: (_target, id) =>
      id.includes("#") ? undefined : { id, chunks: [id, id], name: "" },
  },
);

const DefaultNotFound = () =>
  h(
    "div",
    {
      style: {
        display: "flex",
        minHeight: "100vh",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "system-ui, sans-serif",
      },
    },
    h("h1", { style: { fontSize: 24, fontWeight: 500 } }, "404"),
    h("p", { style: { marginLeft: 20 } }, "This page could not be found."),
  );

const RootLayout = ({ children }) =>
  h("html", { lang: "en" }, h("body", null, children));

/** Next.js 15 passes promises. Next.js 14 code reads the values directly. */
const promiseOf = (values) => Object.assign(Promise.resolve(values), values);

export const render = async ({ segments, page }, request) => {
  setRequest(request);

  const boundary = (name) =>
    registerClientReference(() => {}, request.clientRuntimeUrl, name);
  const NotFoundBoundary = boundary("NotFoundBoundary");
  const ErrorBoundary = boundary("ErrorBoundary");

  const props = {
    params: promiseOf(request.params),
    searchParams: promiseOf(request.searchParams),
  };

  let redirectTo;
  let status = page ? 200 : 404;
  const onError = (error) => {
    const digest = error?.digest;
    if (digest?.startsWith?.(REDIRECT_DIGEST)) {
      redirectTo = digest.slice(REDIRECT_DIGEST.length);
    } else if (digest === NOT_FOUND_DIGEST) {
      status = 404;
    } else if (digest !== "SANDPACK_SCRIPT_PENDING") {
      console.error(error);
    }
    return digest;
  };

  const modules = segments.map(({ layout }) => layout).concat(page);
  const metadata = resolveMetadata(modules.filter(Boolean), props);
  const Metadata = async () =>
    metadataElements(await metadata.catch(() => ({})));
  const MetadataError = async () => {
    await metadata;
  };

  // A route group can hold the root layout, as in app/(site)/layout.tsx
  const rootIndex = Math.max(
    segments.findIndex(({ layout }) => layout),
    0,
  );
  const RootNotFound = segments[0]["not-found"]?.default ?? DefaultNotFound;
  let tree = page
    ? h(
        Fragment,
        { key: request.pathname },
        h(MetadataError),
        h(page.default, props),
      )
    : h(RootNotFound);

  for (const [index, segment] of [...segments.entries()].reverse()) {
    const NotFound =
      segment["not-found"]?.default ?? (index === rootIndex && RootNotFound);
    // Above the root layout there is no <html> to show a fallback in
    if (NotFound && index >= rootIndex) {
      tree = h(
        NotFoundBoundary,
        { renderId: request.id, fallback: h(NotFound) },
        tree,
      );
    }
    if (segment.loading) {
      tree = h(Suspense, { fallback: h(segment.loading.default) }, tree);
    }
    if (segment.error) {
      tree = h(
        ErrorBoundary,
        { renderId: request.id, fallback: segment.error.default },
        tree,
      );
    }
    if (segment.template) {
      tree = h(segment.template.default, { key: request.pathname }, tree);
    }
    const Layout =
      segment.layout?.default ?? (index === rootIndex && RootLayout);
    if (Layout) tree = h(Layout, { params: props.params }, tree);
  }

  const stream = renderToReadableStream(
    {
      tree: h(Fragment, null, h(Metadata), tree),
      stylesheet: request.stylesheet,
      moduleCss: fontCss() + request.moduleCss,
      params: request.params,
    },
    clientModules,
    { onError },
  );
  const body = new Uint8Array(await new Response(stream).arrayBuffer());
  return { body, status, redirectTo };
};
