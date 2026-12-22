/**
 * Messages between the Sandpack client and the almostnode host page.
 *
 * The host page (sandpack-almostnode-host) runs almostnode on its own
 * origin, inside the hidden runtime iframe. Both sides import these types,
 * so a change here shows up as a type error on the other side.
 */
import type {
  NodeRuntimeFileContent,
  NodeRuntimeFileStats,
  NodeRuntimeFilesMap,
  NodeRuntimeProgress,
  NodeRuntimeWatchEvent,
} from "../types";

export const ALMOSTNODE_CHANNEL = "sandpack-almostnode";

/** Sent by a preview page once it can receive injected scripts */
export const PREVIEW_LOADED_MESSAGE_TYPE = "PREVIEW_LOADED";

/** Sent to a preview page to run a script inside it */
export const INJECT_MESSAGE_TYPE = "INJECT_AND_INVOKE";

export interface HostMethods {
  "fs.init": { params: { files: NodeRuntimeFilesMap }; result: void };
  "fs.readFile": { params: { path: string }; result: string };
  "fs.writeFile": {
    params: { path: string; content: NodeRuntimeFileContent };
    result: void;
  };
  "fs.stat": { params: { path: string }; result: NodeRuntimeFileStats };
  "fs.rm": {
    params: { path: string; recursive?: boolean; force?: boolean };
    result: void;
  };
  "fs.watch": {
    params: { watchId: string; includes: string[]; excludes: string[] };
    result: void;
  };
  "shell.run": {
    params: {
      shellId: string;
      command: string;
      args: string[];
      env?: Record<string, string>;
    };
    result: void;
  };
  "shell.kill": { params: { shellId: string }; result: void };
  /** Resolves once the shell's process listens on a port */
  "preview.url": { params: { shellId: string }; result: string };
}

export type HostMethod = keyof HostMethods;

export type HostEvent =
  | { type: "ready" }
  | { type: "fs.watch"; watchId: string; event: NodeRuntimeWatchEvent }
  | { type: "shell.progress"; shellId: string; progress: NodeRuntimeProgress }
  | { type: "shell.stdout"; shellId: string; data: string }
  | { type: "shell.stderr"; shellId: string; data: string }
  | { type: "shell.exit"; shellId: string; exitCode: number; error?: string };

export type HostRequestMessage = {
  [M in HostMethod]: {
    channel: typeof ALMOSTNODE_CHANNEL;
    kind: "request";
    id: number;
    method: M;
    params: HostMethods[M]["params"];
  };
}[HostMethod];

export type HostResponseMessage =
  | {
      channel: typeof ALMOSTNODE_CHANNEL;
      kind: "response";
      id: number;
      ok: true;
      result: unknown;
    }
  | {
      channel: typeof ALMOSTNODE_CHANNEL;
      kind: "response";
      id: number;
      ok: false;
      error: string;
    };

export interface HostEventMessage {
  channel: typeof ALMOSTNODE_CHANNEL;
  kind: "event";
  event: HostEvent;
}

export type HostMessage = HostResponseMessage | HostEventMessage;

export const isHostMessage = (data: unknown): data is HostMessage =>
  typeof data === "object" &&
  data !== null &&
  (data as { channel?: unknown }).channel === ALMOSTNODE_CHANNEL;
