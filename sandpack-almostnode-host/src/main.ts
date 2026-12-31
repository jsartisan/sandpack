import {
  ViteDevServer,
  createContainer,
  stream,
  type ServerBridge,
} from "almostnode";

import {
  ALMOSTNODE_CHANNEL,
  type HostEvent,
  type HostMethod,
  type HostMethods,
  type HostRequestMessage,
} from "../../sandpack-client/src/clients/node/runtime/almostnode/protocol";

import { NextServer } from "./next/server-components/server";
import { injectPreviewClient } from "./preview-client";

const container = createContainer();
const { vfs, runtime, serverBridge } = container;

const send = (event: HostEvent): void => {
  window.parent.postMessage(
    { channel: ALMOSTNODE_CHANNEL, kind: "event", event },
    "*",
  );
};

/**
 * HMR updates from almostnode's dev servers go to one target window. The
 * preview iframe shares this page's origin but is a sibling frame, so the
 * updates travel over a BroadcastChannel that the preview client listens on.
 */
const hmrChannel = new BroadcastChannel("sandpack-almostnode-hmr");
const hmrTarget = {
  postMessage: (message: unknown) => hmrChannel.postMessage(message),
} as unknown as Window;

/**
 * Every HTML page a server returns gets the preview client, which lets
 * Sandpack inject its console, history and resize scripts
 */
const handleRequest = serverBridge.handleRequest.bind(serverBridge);
serverBridge.handleRequest = async (...args) => {
  const response = await handleRequest(...args);
  return injectPreviewClient(response);
};

type DevServer = ViteDevServer | NextServer;

interface Shell {
  abort: AbortController;
  server?: DevServer;
  port: Promise<number>;
}

const shells = new Map<string, Shell>();

const isExcluded = (path: string, excludes: string[]): boolean =>
  path.split("/").some((segment) => excludes.includes(segment));

const portFromArgs = (args: string[], fallback: number): number => {
  const flag = args.findIndex((arg) => arg === "--port" || arg === "-p");
  const value = flag === -1 ? NaN : Number(args[flag + 1]);
  return Number.isInteger(value) ? value : fallback;
};

const startDevServer = (
  command: string,
  args: string[],
): DevServer | undefined => {
  if (command === "vite" && (args.length === 0 || args[0] === "dev")) {
    return new ViteDevServer(vfs, { port: portFromArgs(args, 5173) });
  }

  if (command === "next" && args[0] === "dev") {
    return new NextServer(vfs, runtime, portFromArgs(args, 3000));
  }

  return undefined;
};

type BridgeServer = Parameters<ServerBridge["registerServer"]>[0];

/** The bridge takes http-server-shaped objects; dev servers only handle requests */
const asVirtualServer = (server: DevServer): BridgeServer => ({
  listening: true,
  address: () => ({
    port: server.getPort(),
    address: "0.0.0.0",
    family: "IPv4",
  }),
  handleRequest: (
    method: string,
    url: string,
    headers: Record<string, string>,
    body?: stream.Buffer | string,
  ) =>
    server.handleRequest(
      method,
      url,
      headers,
      typeof body === "string" ? stream.Buffer.from(body) : body,
    ),
});

const waitForServer = (): Promise<number> =>
  new Promise((resolve) => {
    serverBridge.once("server-ready", (port: number) => resolve(port));
  });

const runShell = async ({
  shellId,
  command,
  args,
}: HostMethods["shell.run"]["params"]): Promise<void> => {
  const abort = new AbortController();
  const server = startDevServer(command, args);

  if (server) {
    // almostnode's built-in Vite and Next.js servers load packages from a
    // CDN, so they start without an install step
    send({
      type: "shell.progress",
      shellId,
      progress: { state: "starting_command" },
    });
    server.setHMRTarget(hmrTarget);
    serverBridge.registerServer(asVirtualServer(server), server.getPort());
    server.start();
    shells.set(shellId, {
      abort,
      server,
      port: Promise.resolve(server.getPort()),
    });
    send({
      type: "shell.progress",
      shellId,
      progress: { state: "command_running" },
    });
    return;
  }

  // Anything else runs as a real Node process. Its http servers register
  // themselves with the bridge when they listen.
  const port = waitForServer();
  shells.set(shellId, { abort, port });

  send({
    type: "shell.progress",
    shellId,
    progress: { state: "downloading_manifest" },
  });
  const install = await container.run("npm install", {
    signal: abort.signal,
    onStdout: (data) => send({ type: "shell.stdout", shellId, data }),
    onStderr: (data) => send({ type: "shell.stderr", shellId, data }),
  });
  if (install.exitCode !== 0) {
    send({
      type: "shell.exit",
      shellId,
      exitCode: install.exitCode,
      error: install.stderr,
    });
    return;
  }

  send({
    type: "shell.progress",
    shellId,
    progress: { state: "starting_command" },
  });
  void container
    .run([command, ...args].join(" "), {
      signal: abort.signal,
      onStdout: (data) => send({ type: "shell.stdout", shellId, data }),
      onStderr: (data) => send({ type: "shell.stderr", shellId, data }),
    })
    .then(({ exitCode, stderr }) => {
      if (!abort.signal.aborted && exitCode !== 0) {
        send({ type: "shell.exit", shellId, exitCode, error: stderr });
      }
    });
  send({
    type: "shell.progress",
    shellId,
    progress: { state: "command_running" },
  });
};

const notifyFileChanged = (path: string): void => {
  for (const { server } of shells.values()) {
    if (server instanceof NextServer) void server.fileChanged(path);
  }
};

const handlers: {
  [M in HostMethod]: (
    params: HostMethods[M]["params"],
  ) => HostMethods[M]["result"] | Promise<HostMethods[M]["result"]>;
} = {
  "fs.init": ({ files }) => {
    for (const [path, content] of Object.entries(files)) {
      vfs.mkdirSync(path.slice(0, path.lastIndexOf("/")) || "/", {
        recursive: true,
      });
      vfs.writeFileSync(path, content);
    }
  },
  "fs.readFile": ({ path }) => vfs.readFileSync(path, "utf8"),
  "fs.writeFile": ({ path, content }) => {
    vfs.mkdirSync(path.slice(0, path.lastIndexOf("/")) || "/", {
      recursive: true,
    });
    vfs.writeFileSync(path, content);
    notifyFileChanged(path);
  },
  "fs.stat": ({ path }) => {
    const stats = vfs.statSync(path);
    return { type: stats.isDirectory() ? "dir" : "file" };
  },
  "fs.rm": ({ path, recursive, force }) => {
    if (!vfs.existsSync(path)) {
      if (force) return;
      throw new Error(`ENOENT: no such file or directory, rm '${path}'`);
    }
    if (!vfs.statSync(path).isDirectory()) {
      vfs.unlinkSync(path);
      notifyFileChanged(path);
      return;
    }
    if (!recursive) throw new Error(`EISDIR: is a directory, rm '${path}'`);
    for (const entry of vfs.readdirSync(path)) {
      handlers["fs.rm"]({ path: `${path}/${entry}`, recursive, force });
    }
    vfs.rmdirSync(path);
  },
  "fs.watch": ({ watchId, excludes }) => {
    vfs.on("change", (path) => {
      if (isExcluded(path, excludes)) return;
      send({ type: "fs.watch", watchId, event: { type: "change", path } });
    });
    vfs.on("delete", (path) => {
      if (isExcluded(path, excludes)) return;
      send({ type: "fs.watch", watchId, event: { type: "remove", path } });
    });
  },
  "shell.run": runShell,
  "shell.kill": ({ shellId }) => {
    const shell = shells.get(shellId);
    if (!shell) return;
    shell.abort.abort();
    if (shell.server) {
      shell.server.stop();
      serverBridge.unregisterServer(shell.server.getPort());
    }
    shells.delete(shellId);
  },
  "preview.url": async ({ shellId }) => {
    const shell = shells.get(shellId);
    if (!shell) throw new Error(`No shell with id ${shellId}`);
    return serverBridge.getServerUrl(await shell.port);
  },
};

window.addEventListener("message", async (event: MessageEvent) => {
  const message = event.data as HostRequestMessage;
  if (message?.channel !== ALMOSTNODE_CHANNEL || message.kind !== "request") {
    return;
  }

  const reply = (
    body: { ok: true; result: unknown } | { ok: false; error: string },
  ) =>
    window.parent.postMessage(
      {
        channel: ALMOSTNODE_CHANNEL,
        kind: "response",
        id: message.id,
        ...body,
      },
      "*",
    );

  try {
    const handler = handlers[message.method] as (params: unknown) => unknown;
    reply({ ok: true, result: await handler(message.params) });
  } catch (error) {
    reply({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

serverBridge
  .initServiceWorker({ swUrl: "/__sw__.js" })
  .then(() => send({ type: "ready" }))
  .catch((error: unknown) => {
    console.error("[sandpack-almostnode-host] service worker failed", error);
  });
