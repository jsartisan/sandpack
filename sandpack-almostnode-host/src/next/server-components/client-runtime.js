import {
  Component,
  createElement as h,
  startTransition,
  use,
  useEffect,
  useInsertionEffect,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { createFromReadableStream } from "react-server-dom-webpack/client.browser";

const base = location.pathname.match(/^\/__virtual__\/\d+/)?.[0] ?? "";

const requestPage = async () => {
  const path = location.pathname.slice(base.length) || "/";
  const response = await fetch(
    `${base}/_next/server-components/render?url=${encodeURIComponent(path + location.search)}`,
  );

  const redirectTo = response.headers.get("x-redirect-to");
  if (redirectTo) {
    if (/^(https?:)?\/\//.test(redirectTo)) {
      location.href = redirectTo;
      return new Promise(() => {});
    }
    const basePath = window.__NEXT_BASE_PATH__ ?? "";
    history.replaceState(
      {},
      "",
      redirectTo.startsWith("/") ? base + basePath + redirectTo : redirectTo,
    );
    return requestPage();
  }
  if (response.status === 500) throw new Error(await response.text());

  const page = await createFromReadableStream(response.body);
  // The next/navigation hooks read the route's params from here
  window.__NEXT_ROUTE_PARAMS__ = page.params;
  return page;
};

/** Clears a boundary's caught error once the server has rendered again */
const resetOnRender = ({ renderId }, state) =>
  renderId === state.renderId ? null : { error: undefined, renderId };

export class NotFoundBoundary extends Component {
  state = {};

  static getDerivedStateFromError(error) {
    if (error?.digest !== "NEXT_NOT_FOUND") throw error;
    return { error };
  }

  static getDerivedStateFromProps = resetOnRender;

  render() {
    return this.state.error ? this.props.fallback : this.props.children;
  }
}

export class ErrorBoundary extends Component {
  state = {};

  static getDerivedStateFromProps = resetOnRender;

  static getDerivedStateFromError(error) {
    if (error?.digest === "NEXT_NOT_FOUND") throw error;
    return { error };
  }

  render() {
    const { error } = this.state;
    if (error === undefined) return this.props.children;
    return h(this.props.fallback, {
      error,
      reset: () => this.setState({ error: undefined }),
    });
  }
}

const ErrorPage = ({ error }) =>
  h(
    "html",
    null,
    h(
      "body",
      null,
      h(
        "pre",
        {
          style: {
            margin: 0,
            padding: 20,
            color: "#c00",
            whiteSpace: "pre-wrap",
          },
        },
        error?.message ?? String(error),
      ),
    ),
  );

class PageErrorBoundary extends Component {
  state = { error: undefined, page: this.props.page };

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps({ page }, state) {
    return page === state.page ? null : { error: undefined, page };
  }

  render() {
    const { error } = this.state;
    return error === undefined ? this.props.children : h(ErrorPage, { error });
  }
}

const useStyle = (css, type) =>
  useInsertionEffect(() => {
    const style = document.createElement("style");
    style.type = type;
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  }, [css, type]);

const Page = ({ page }) => {
  const { tree, stylesheet, moduleCss } = use(page);
  useStyle(stylesheet.css, stylesheet.needsTailwind ? "text/tailwindcss" : "");
  useStyle(moduleCss, "");

  useEffect(() => {
    if (stylesheet.warning) console.warn(stylesheet.warning);
  }, [stylesheet.warning]);

  return tree;
};

// The first page can take seconds to load, and edits in that time count too
let isStale = false;
let onServerUpdate = () => {
  isStale = true;
};
window.addEventListener("message", ({ data }) => {
  if (data?.channel === "next-hmr" && data.type === "server-update") {
    onServerUpdate();
  }
});

const App = ({ firstPage }) => {
  const [page, setPage] = useState(firstPage);

  useEffect(() => {
    const load = () => startTransition(() => setPage(requestPage()));

    let { pathname } = location;
    const onNavigate = (event) => {
      // next/link and useRouter dispatch popstate themselves after a push.
      // The browser restores the scroll position for its own.
      if (!event.isTrusted && location.pathname !== pathname) {
        window.scrollTo(0, 0);
      }
      ({ pathname } = location);
      load();
    };
    window.addEventListener("popstate", onNavigate);
    onServerUpdate = load;
    if (isStale) load();
    return () => window.removeEventListener("popstate", onNavigate);
  }, []);

  return h(PageErrorBoundary, { page }, h(Page, { page }));
};

createRoot(document).render(h(App, { firstPage: requestPage() }));
