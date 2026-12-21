/* eslint-disable @typescript-eslint/ban-ts-comment */

// get the bundled file, which contains all dependencies
// @ts-ignore
import consoleHook from "../../../inject-scripts/dist/consoleHook.js";
import type { NodeRuntime } from "../runtime";

import { setupHistoryListeners } from "./historyListener";
import { watchResize } from "./resize.js";

const scripts = [
  { code: setupHistoryListeners.toString(), id: "historyListener" },
  {
    code: "function consoleHook({ scope }) {" + consoleHook + "\n};",
    id: "consoleHook",
  },
  { code: watchResize.toString(), id: "watchResize" },
];

export const injectScriptToIframe = (
  runtime: NodeRuntime,
  iframe: HTMLIFrameElement,
  channelId: string,
): void => {
  scripts.forEach(({ code, id }) => {
    runtime.injectScript(iframe, {
      uid: id,
      code: `exports.activate = ${code}`,
      scope: { channelId },
    });
  });
};
