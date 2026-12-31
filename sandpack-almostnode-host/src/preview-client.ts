import type { ResponseData } from "almostnode";

import {
  INJECT_MESSAGE_TYPE,
  PREVIEW_LOADED_MESSAGE_TYPE,
} from "../../sandpack-client/src/clients/node/runtime/almostnode/protocol";

import { WEBSOCKET_CHANNEL } from "./websocket-bridge";

/**
 * Runs inside every preview page. It forwards HMR updates from the host
 * page, routes WebSockets for virtual servers through the host, runs the
 * scripts Sandpack injects, and tells Sandpack it loaded. It is serialized
 * with toString(), so it must not use anything from this module's scope.
 */
function previewClient(
  injectType: string,
  loadedType: string,
  wsChannelName: string,
): void {
  const hmr = new BroadcastChannel("sandpack-almostnode-hmr");
  hmr.onmessage = (event) => window.postMessage(event.data, "*");

  // The page is served from /__virtual__/<port>/ on the host's origin.
  // WebSockets to this origin or to localhost:<port> belong to a virtual
  // server, which only the host page can reach.
  const virtualPort = Number(
    /^\/__virtual__\/(\d+)/.exec(location.pathname)?.[1],
  );
  const NativeWebSocket = window.WebSocket;
  const wsChannel = new BroadcastChannel(wsChannelName);

  const targetOf = (url: URL): { port: number; path: string } | undefined => {
    if (url.host === location.host) {
      const match = /^\/__virtual__\/(\d+)(\/.*)?$/.exec(url.pathname);
      return match
        ? { port: Number(match[1]), path: (match[2] ?? "/") + url.search }
        : virtualPort
          ? { port: virtualPort, path: url.pathname + url.search }
          : undefined;
    }
    if (/^(localhost|127\.0\.0\.1)$/.test(url.hostname) && url.port) {
      return { port: Number(url.port), path: url.pathname + url.search };
    }
    return undefined;
  };

  class BridgedWebSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readyState = 0;
    protocol = "";
    extensions = "";
    bufferedAmount = 0;
    binaryType: BinaryType = "blob";
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    private readonly id = Math.random().toString(36).slice(2);
    private readonly listener = (event: MessageEvent) =>
      this.receive(event.data);

    constructor(
      readonly url: string,
      target: { port: number; path: string },
      protocols: string[],
    ) {
      super();
      wsChannel.addEventListener("message", this.listener);
      wsChannel.postMessage({
        type: "open",
        id: this.id,
        port: target.port,
        url: target.path,
        protocols,
      });
    }

    send(data: string | ArrayBuffer | ArrayBufferView | Blob): void {
      if (this.readyState !== 1)
        throw new DOMException("Not open", "InvalidStateError");
      if (typeof data === "string" || data instanceof ArrayBuffer) {
        wsChannel.postMessage({ type: "send", id: this.id, data });
      } else if (data instanceof Blob) {
        data
          .arrayBuffer()
          .then((buffer) =>
            wsChannel.postMessage({ type: "send", id: this.id, data: buffer }),
          );
      } else {
        const bytes = new Uint8Array(
          data.buffer,
          data.byteOffset,
          data.byteLength,
        );
        wsChannel.postMessage({
          type: "send",
          id: this.id,
          data: bytes.slice().buffer,
        });
      }
    }

    close(code = 1000, reason = ""): void {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      wsChannel.postMessage({ type: "close", id: this.id, code, reason });
      this.closed(code, reason);
    }

    private fire(event: Event): void {
      const handler = (this as unknown as Record<string, unknown>)[
        `on${event.type}`
      ];
      if (typeof handler === "function") handler.call(this, event);
      this.dispatchEvent(event);
    }

    private closed(code: number, reason: string): void {
      wsChannel.removeEventListener("message", this.listener);
      this.readyState = 3;
      if (code === 1006) this.fire(new Event("error"));
      this.fire(
        new CloseEvent("close", { code, reason, wasClean: code !== 1006 }),
      );
    }

    private receive(data: {
      type: string;
      id: string;
      [key: string]: unknown;
    }): void {
      if (data.id !== this.id) return;
      if (data.type === "open") {
        this.readyState = 1;
        this.protocol = String(data.protocol);
        this.fire(new Event("open"));
      } else if (data.type === "message") {
        const payload = data.data;
        this.fire(
          new MessageEvent("message", {
            data:
              typeof payload === "string" || this.binaryType === "arraybuffer"
                ? payload
                : new Blob([payload as ArrayBuffer]),
          }),
        );
      } else if (data.type === "close" && this.readyState < 3) {
        this.closed(Number(data.code), String(data.reason));
      }
    }
  }

  window.WebSocket = new Proxy(NativeWebSocket, {
    construct(
      native,
      [url, protocols]: [string | URL, string | string[] | undefined],
    ) {
      const parsed = new URL(url, location.href);
      const target = targetOf(parsed);
      if (!target) return new native(url, protocols);
      const list = protocols === undefined ? [] : [protocols].flat();
      return new BridgedWebSocket(parsed.href, target, list);
    },
  });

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

const SCRIPT = `<script>(${previewClient.toString()})(${[
  INJECT_MESSAGE_TYPE,
  PREVIEW_LOADED_MESSAGE_TYPE,
  WEBSOCKET_CHANNEL,
]
  .map((value) => JSON.stringify(value))
  .join(", ")});</script>`;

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
