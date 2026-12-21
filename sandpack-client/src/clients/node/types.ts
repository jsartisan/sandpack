import type {
  BaseSandpackMessage,
  SandpackErrorMessage,
  SandpackLogLevel,
} from "../..";

import type { NodeRuntimeFilesMap, NodeRuntimeProgress } from "./runtime/types";

type SandpackStandartMessages =
  | {
      type: "start";
      firstLoad?: boolean;
    }
  | {
      type: "done";
      compilatonError: boolean;
    };

type SandpackBundlerMessages =
  | {
      type: "compile";
      modules: NodeRuntimeFilesMap;
      template?: string;
      logLevel?: SandpackLogLevel;
    }
  | ({
      type: "action";
      action: "show-error";
    } & SandpackErrorMessage)
  | {
      type: "action";
      action: "notification";
      notificationType: "error";
      title: string;
    };

type SandpackFSMessages =
  | { type: "fs/change"; path: string; content: string }
  | { type: "fs/remove"; path: string };

type SandpackURLsMessages =
  | {
      type: "urlchange";
      url: string;
      back: boolean;
      forward: boolean;
    }
  | {
      type: "refresh";
    }
  | {
      type: "urlback";
    }
  | {
      type: "urlforward";
    };

type SandpackShellMessages =
  | { type: "shell/restart" }
  | { type: "shell/openPreview" }
  | {
      type: "shell/progress";
      data: NodeRuntimeProgress & { command?: string };
    };

export type SandpackNodeMessage = BaseSandpackMessage &
  (
    | SandpackStandartMessages
    | SandpackURLsMessages
    | SandpackBundlerMessages
    | SandpackShellMessages
    | { type: "connected" }
    | {
        type: "stdout";
        payload: SandpackShellStdoutData;
      }
    | SandpackFSMessages
  );

export interface SandpackShellStdoutData {
  data?: string;
  type?: "out" | "err";
}
