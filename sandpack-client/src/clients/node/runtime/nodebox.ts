import {
  INJECT_MESSAGE_TYPE,
  Nodebox,
  PREVIEW_LOADED_MESSAGE_TYPE,
} from "@codesandbox/nodebox";
import type { InjectMessage } from "@codesandbox/nodebox";

import type {
  NodeRuntime,
  NodeRuntimeFactory,
  NodeRuntimeWatchEvent,
} from "./types";

/**
 * Node runtime backed by CodeSandbox's hosted Nodebox emulator
 */
export const createNodeboxRuntime: NodeRuntimeFactory = ({
  iframe,
  runtimeUrl,
}): NodeRuntime => {
  const emulator = new Nodebox({ iframe, runtimeUrl });

  return {
    connect: () => emulator.connect(),

    fs: {
      init: (files) => emulator.fs.init(files),
      readFile: (path, encoding) => emulator.fs.readFile(path, encoding),
      writeFile: (path, content, options = {}) =>
        emulator.fs.writeFile(path, content, options),
      stat: (path) => emulator.fs.stat(path),
      rm: (path, options) => emulator.fs.rm(path, options),
      watch: (includes, excludes, listener) =>
        // Nodebox's event type is `Omit<>` of a union, which loses the
        // discriminant, but the payload shape is the same
        emulator.fs.watch(includes, excludes, (event) =>
          listener(event as NodeRuntimeWatchEvent | undefined),
        ),
    },

    shell: {
      create: () => emulator.shell.create(),
    },

    preview: {
      getUrlByProcessId: async (processId) => {
        const { url } = await emulator.preview.getByShellId(processId);
        return url;
      },
    },

    isPreviewLoadedMessage: (data) =>
      typeof data === "object" &&
      data !== null &&
      (data as { type?: unknown }).type === PREVIEW_LOADED_MESSAGE_TYPE,

    injectScript: (target, { uid, code, scope }) => {
      const message: InjectMessage = {
        uid,
        type: INJECT_MESSAGE_TYPE,
        code,
        scope,
      };

      target.contentWindow?.postMessage(message, "*");
    },
  };
};
