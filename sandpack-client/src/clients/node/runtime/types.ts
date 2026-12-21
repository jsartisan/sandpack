/**
 * Runtime-agnostic contract for the Node environment.
 *
 * `SandpackNode` only talks to a runtime through this interface, so the
 * engine that actually runs Node (Nodebox today) can be swapped without
 * touching the client.
 */

export type NodeRuntimeFileContent = string | Uint8Array;

export type NodeRuntimeFilesMap = Record<string, NodeRuntimeFileContent>;

export interface NodeRuntimeCommandOptions {
  cwd?: string;
  env?: Record<string, string>;
}

/**
 * Progress reported while a command boots, e.g. installing dependencies.
 */
export type NodeRuntimeProgress =
  | { state: "downloading_manifest" }
  | {
      state: "downloaded_module";
      name: string;
      version: string;
      totalPending: number;
    }
  | { state: "starting_command" }
  | { state: "command_running" };

export type NodeRuntimeWatchEvent =
  | { type: "create"; path: string }
  | { type: "remove"; path: string }
  | { type: "change"; path: string }
  | { type: "rename"; oldPath: string; newPath: string }
  | { type: "close" };

export interface NodeRuntimeFileStats {
  type: "dir" | "file" | "link";
}

export interface NodeRuntimeFileSystem {
  /** Seed the file system with the initial files */
  init(files: NodeRuntimeFilesMap): Promise<void>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(
    path: string,
    content: NodeRuntimeFileContent,
    options?: { recursive?: boolean },
  ): Promise<void>;
  stat(path: string): Promise<NodeRuntimeFileStats>;
  rm(
    path: string,
    options?: { recursive?: boolean; force?: boolean },
  ): Promise<void>;
  watch(
    includes: string[],
    excludes: string[],
    listener: (event?: NodeRuntimeWatchEvent) => void,
  ): Promise<unknown>;
}

export interface NodeRuntimeStream {
  on(event: "data", listener: (data: string) => void): unknown;
}

export interface NodeRuntimeProcess {
  readonly state: "running" | "idle";
  stdout: NodeRuntimeStream;
  stderr: NodeRuntimeStream;
  runCommand(
    command: string,
    args: string[],
    options?: NodeRuntimeCommandOptions,
  ): Promise<{ id: string }>;
  on(
    event: "exit",
    listener: (exitCode: number, error?: { message: string }) => void,
  ): Promise<void>;
  on(
    event: "progress",
    listener: (status: NodeRuntimeProgress) => void,
  ): Promise<void>;
  kill(): Promise<void>;
}

export interface NodeRuntimeInjectScript {
  /** Unique id of the script */
  uid: string;
  /** Module source; must assign `exports.activate` */
  code: string;
  scope: Record<string, unknown>;
}

export interface NodeRuntime {
  /** Boot the runtime and wait until it is ready */
  connect(): Promise<void>;
  fs: NodeRuntimeFileSystem;
  shell: {
    create(): NodeRuntimeProcess;
  };
  preview: {
    /** URL of the server started by the given process */
    getUrlByProcessId(processId: string): Promise<string>;
  };
  /**
   * Whether a `message` event posted to the host window means a preview
   * iframe finished loading and is ready to receive injected scripts
   */
  isPreviewLoadedMessage(data: unknown): boolean;
  /** Run a script inside a preview iframe */
  injectScript(
    iframe: HTMLIFrameElement,
    script: NodeRuntimeInjectScript,
  ): void;
}

export interface NodeRuntimeFactoryOptions {
  /** Hidden iframe that the runtime may use to host itself */
  iframe: HTMLIFrameElement;
  /** Where the runtime is hosted, from the client's `bundlerURL` option */
  runtimeUrl?: string;
}

export type NodeRuntimeFactory = (
  options: NodeRuntimeFactoryOptions,
) => NodeRuntime;
