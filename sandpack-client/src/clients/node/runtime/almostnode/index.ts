import type {
  NodeRuntime,
  NodeRuntimeFactory,
  NodeRuntimeProcess,
  NodeRuntimeProgress,
  NodeRuntimeWatchEvent,
} from "../types";

import {
  ALMOSTNODE_CHANNEL,
  INJECT_MESSAGE_TYPE,
  PREVIEW_LOADED_MESSAGE_TYPE,
  isHostMessage,
} from "./protocol";
import type { HostEvent, HostMethod, HostMethods } from "./protocol";

let nextId = 0;
const uniqueId = (prefix: string): string => `${prefix}-${++nextId}`;

/**
 * Node runtime backed by almostnode, an open-source Node.js emulator.
 *
 * almostnode runs inside the hidden iframe from a host page
 * (`sandpack-almostnode-host`) that must be deployed on its own origin and
 * passed as `bundlerURL`. Vite and Next.js dev commands run on almostnode's
 * built-in servers, which serve packages from a CDN and ignore Vite plugins.
 */
export const createAlmostnodeRuntime: NodeRuntimeFactory = ({
  iframe,
  runtimeUrl,
}): NodeRuntime => {
  if (!runtimeUrl) {
    throw new Error(
      "The almostnode runtime needs `bundlerURL` set to a deployed sandpack-almostnode-host page",
    );
  }

  const hostOrigin = new URL(runtimeUrl).origin;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  const eventListeners = new Set<(event: HostEvent) => void>();
  let ready: Promise<void> | undefined;

  window.addEventListener("message", (message: MessageEvent) => {
    if (message.origin !== hostOrigin || !isHostMessage(message.data)) return;

    const data = message.data;
    if (data.kind === "event") {
      eventListeners.forEach((listener) => listener(data.event));
      return;
    }

    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.ok) request.resolve(data.result);
    else request.reject(new Error(data.error));
  });

  const onEvent = (listener: (event: HostEvent) => void): void => {
    eventListeners.add(listener);
  };

  const call = async <M extends HostMethod>(
    method: M,
    params: HostMethods[M]["params"],
  ): Promise<HostMethods[M]["result"]> => {
    await ready;
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      iframe.contentWindow?.postMessage(
        { channel: ALMOSTNODE_CHANNEL, kind: "request", id, method, params },
        hostOrigin,
      );
    });
  };

  const createShell = (): NodeRuntimeProcess => {
    const shellId = uniqueId("shell");
    const stdout = new Set<(data: string) => void>();
    const stderr = new Set<(data: string) => void>();
    const exit = new Set<(code: number, error?: { message: string }) => void>();
    const progress = new Set<(status: NodeRuntimeProgress) => void>();
    let state: "running" | "idle" = "idle";

    onEvent((event) => {
      if (!("shellId" in event) || event.shellId !== shellId) return;
      switch (event.type) {
        case "shell.stdout":
          stdout.forEach((listener) => listener(event.data));
          break;
        case "shell.stderr":
          stderr.forEach((listener) => listener(event.data));
          break;
        case "shell.progress":
          progress.forEach((listener) => listener(event.progress));
          break;
        case "shell.exit":
          state = "idle";
          exit.forEach((listener) =>
            listener(
              event.exitCode,
              event.error ? { message: event.error } : undefined,
            ),
          );
          break;
      }
    });

    return {
      get state() {
        return state;
      },
      stdout: { on: (_event, listener) => stdout.add(listener) },
      stderr: { on: (_event, listener) => stderr.add(listener) },
      async runCommand(command, args, options = {}) {
        state = "running";
        await call("shell.run", { shellId, command, args, env: options.env });
        return { id: shellId };
      },
      async on(
        event: "exit" | "progress",
        listener:
          | ((code: number, error?: { message: string }) => void)
          | ((status: NodeRuntimeProgress) => void),
      ) {
        if (event === "exit") {
          exit.add(listener as (code: number) => void);
        } else {
          progress.add(listener as (status: NodeRuntimeProgress) => void);
        }
      },
      async kill() {
        state = "idle";
        await call("shell.kill", { shellId });
      },
    };
  };

  return {
    connect() {
      ready ??= new Promise<void>((resolve) => {
        onEvent((event) => {
          if (event.type === "ready") resolve();
        });
        iframe.setAttribute("src", runtimeUrl);
      });
      return ready;
    },

    fs: {
      init: (files) => call("fs.init", { files }),
      readFile: (path) => call("fs.readFile", { path }),
      writeFile: (path, content) => call("fs.writeFile", { path, content }),
      stat: (path) => call("fs.stat", { path }),
      rm: (path, options = {}) => call("fs.rm", { path, ...options }),
      async watch(includes, excludes, listener) {
        const watchId = uniqueId("watch");
        onEvent((event) => {
          if (event.type === "fs.watch" && event.watchId === watchId) {
            listener(event.event as NodeRuntimeWatchEvent);
          }
        });
        await call("fs.watch", { watchId, includes, excludes });
        return watchId;
      },
    },

    shell: { create: createShell },

    preview: {
      getUrlByProcessId: (processId) =>
        call("preview.url", { shellId: processId }),
    },

    isPreviewLoadedMessage: (data) =>
      typeof data === "object" &&
      data !== null &&
      (data as { type?: unknown }).type === PREVIEW_LOADED_MESSAGE_TYPE,

    injectScript: (target, { uid, code, scope }) => {
      target.contentWindow?.postMessage(
        { uid, type: INJECT_MESSAGE_TYPE, code, scope },
        hostOrigin,
      );
    },
  };
};
