import type { VirtualFS } from "almostnode";

import { majorVersion, requestedVersion } from "./versions";

const TAILWIND_3_SCRIPT = '<script src="https://cdn.tailwindcss.com"></script>';
/** almostnode's inline script for tailwind.config, which needs Tailwind 3 */
const TAILWIND_3_CONFIG_SCRIPT =
  /<script>\s*tailwind\.config = [\s\S]*?<\/script>/;
const GLOBAL_CSS_LINK =
  /<link rel="stylesheet" href="[^"]*\/(app\/globals|styles\/globals?)\.css">\s*/g;
const TAILWIND_4_IMPORT = /@import\s*["']tailwindcss/;
const TAILWIND_3_DIRECTIVE = /@(tailwind|apply)\s/;
const TAILWIND_JS_AT_RULE =
  /@(plugin|config)\s+(["'])(.+?)\2\s*(?:;|\{[^}]*\})/g;

/**
 * A script adds the element, because the browser would otherwise fetch the
 * `tailwindcss` import as a URL when it scans the HTML
 */
const tailwindSource = (css: string): string => {
  const text = JSON.stringify(css).replaceAll("<", "\\u003c");
  return `<script>document.head.append(Object.assign(document.createElement("style"), { type: "text/tailwindcss", textContent: ${text} }))</script>`;
};

/** Which script and `<style>` type a project's own CSS needs */
export const adaptTailwindCss = (css: string) => {
  const usesTailwind4 = TAILWIND_4_IMPORT.test(css);
  const skipped: string[] = [];
  if (usesTailwind4) {
    // The browser build throws on these, which would drop every style
    css = css.replace(TAILWIND_JS_AT_RULE, (_rule, kind, _quote, name) => {
      skipped.push(`@${kind} "${name}"`);
      return "";
    });
  }
  return {
    css,
    usesTailwind4,
    needsTailwind: usesTailwind4 || TAILWIND_3_DIRECTIVE.test(css),
    warning:
      skipped.length > 0
        ? `Tailwind plugins and config files don't run in the browser preview. Skipped ${skipped.join(", ")}.`
        : undefined,
  };
};

/** Swaps almostnode's Tailwind 3 script for the build that the project uses */
export const injectTailwind = (
  html: string,
  vfs: VirtualFS,
  usesTailwind4: boolean,
  styleTags: string[] = [],
): string => {
  const version = requestedVersion(vfs, "tailwindcss");
  const tags: string[] = [];
  if (usesTailwind4) {
    html = html.replace(TAILWIND_3_CONFIG_SCRIPT, "");
    tags.push(
      `<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@${version ?? 4}"></script>`,
    );
  } else if ((majorVersion(version ?? "") ?? 3) < 4) {
    tags.push(TAILWIND_3_SCRIPT);
  }
  return html.replace(TAILWIND_3_SCRIPT, () =>
    [...tags, ...styleTags].join("\n"),
  );
};

export const removeGlobalCssLinks = (html: string): string =>
  html.replace(GLOBAL_CSS_LINK, "");

/**
 * Puts a page's CSS in its HTML, with the Tailwind browser build that
 * matches the project. almostnode always loads Tailwind 3 and only links
 * global CSS from a few fixed paths.
 */
export const injectStyles = (
  html: string,
  css: string,
  vfs: VirtualFS,
): string => {
  const adapted = adaptTailwindCss(css);
  const tags: string[] = [];
  if (adapted.warning) {
    tags.push(
      `<script>console.warn(${JSON.stringify(adapted.warning)})</script>`,
    );
  }
  if (adapted.css) {
    tags.push(
      adapted.needsTailwind
        ? tailwindSource(adapted.css)
        : `<style>${adapted.css.replaceAll("</style", "<\\/style")}</style>`,
    );
    html = removeGlobalCssLinks(html);
  }
  return injectTailwind(html, vfs, adapted.usesTailwind4, tags);
};
