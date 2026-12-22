import type { ResponseData } from "almostnode";

import {
  INJECT_MESSAGE_TYPE,
  PREVIEW_LOADED_MESSAGE_TYPE,
} from "../../sandpack-client/src/clients/node/runtime/almostnode/protocol";

/**
 * Runs inside every preview page. It forwards HMR updates from the host
 * page, runs the scripts Sandpack injects, and tells Sandpack it loaded.
 */
function previewClient(injectType: string, loadedType: string): void {
  const hmr = new BroadcastChannel("sandpack-almostnode-hmr");
  hmr.onmessage = (event) => window.postMessage(event.data, "*");

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.type !== injectType) return;
    try {
      const exports: { activate?: (args: { scope: unknown }) => void } = {};
      new Function("exports", data.code)(exports);
      exports.activate?.({ scope: data.scope });
    } catch (error) {
      console.error(error);
    }
  });

  // Sandpack's resize script reads document.body as soon as it arrives
  const loaded = () => window.parent.postMessage({ type: loadedType }, "*");
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", loaded, { once: true });
  } else {
    loaded();
  }
}

const SCRIPT = `<script>(${previewClient.toString()})(${JSON.stringify(
  INJECT_MESSAGE_TYPE,
)}, ${JSON.stringify(PREVIEW_LOADED_MESSAGE_TYPE)});</script>`;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const injectPreviewClient = (response: ResponseData): ResponseData => {
  const contentType = Object.entries(response.headers).find(
    ([name]) => name.toLowerCase() === "content-type",
  )?.[1];
  if (!contentType?.includes("text/html")) return response;

  const html = decoder.decode(response.body);
  const injected = /<head[^>]*>/i.test(html)
    ? html.replace(/<head[^>]*>/i, (head) => head + SCRIPT)
    : SCRIPT + html;
  const body = encoder.encode(injected);

  const headers = Object.fromEntries(
    Object.entries(response.headers).filter(
      ([name]) => name.toLowerCase() !== "content-length",
    ),
  );

  return { ...response, headers, body: body as ResponseData["body"] };
};
