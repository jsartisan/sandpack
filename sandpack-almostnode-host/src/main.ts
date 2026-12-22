import {
  NextDevServer,
  ViteDevServer,
  createContainer,
  stream,
  type DevServer,
  type ServerBridge,
} from "almostnode";

import {
  ALMOSTNODE_CHANNEL,
  type HostEvent,
  type HostMethod,
  type HostMethods,
  type HostRequestMessage,
} from "../../sandpack-client/src/clients/node/runtime/almostnode/protocol";

import { injectPreviewClient } from "./preview-client";
import { startWebSocketBridge } from "./websocket-bridge";

const container = createContainer();
const { vfs, serverBridge } = container;

startWebSocketBridge(serverBridge);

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
 * Sandpack inject its console, history and resize scripts. Requests from the
 * service worker carry no Host header (browsers withhold it), and Vite 5.4.12
 * and later reject requests without an allowed host.
 */
const handleRequest = serverBridge.handleRequest.bind(serverBridge);
serverBridge.handleRequest = async (port, method, url, headers, body) => {
  const response = await handleRequest(
    port,
    method,
    url,
    { host: `localhost:${port}`, ...headers },
    body,
  );
  return injectPreviewClient(response);
};

interface Shell {
  abort: AbortController;
  server?: DevServer;
  port: Promise<number>;
}

const shells = new Map<string, Shell>();

/**
 * Real Node processes need the project out of the filesystem root. Tools
 * assume that a project never sits at "/": there, Vite's dependency scanner
 * skips every source file, its watcher restarts Vite in a loop, and its
 * package lookup never ends. almostnode's built-in servers read fixed paths
 * at "/", so Sandpack's files start there, and move to PROJECT_DIR when the
 * first Node process starts. Sandpack keeps using its own paths.
 */
const PROJECT_DIR = "/project";
let projectRoot = "/";

const toVfs = (path: string): string =>
  projectRoot === "/" ? path : projectRoot + path;

const fromVfs = (path: string): string | undefined => {
  if (projectRoot === "/") return path;
  return path.startsWith(`${projectRoot}/`)
    ? path.slice(projectRoot.length)
    : undefined;
};

const parentDir = (path: string): string =>
  path.slice(0, path.lastIndexOf("/")) || "/";

const writeFile = (path: string, content: string | Uint8Array): void => {
  vfs.mkdirSync(parentDir(toVfs(path)), { recursive: true });
  vfs.writeFileSync(toVfs(path), content);
};

const removePath = (path: string, recursive: boolean): void => {
  if (!vfs.statSync(path).isDirectory()) {
    vfs.unlinkSync(path);
    return;
  }
  if (!recursive) throw new Error(`EISDIR: is a directory, rm '${path}'`);
  for (const entry of vfs.readdirSync(path)) {
    removePath(`${path === "/" ? "" : path}/${entry}`, true);
  }
  vfs.rmdirSync(path);
};

const moveProjectOutOfRoot = (): void => {
  if (projectRoot !== "/") return;
  // Set first, so the watch events of the move don't reach Sandpack as deletes
  projectRoot = PROJECT_DIR;
  vfs.mkdirSync(PROJECT_DIR, { recursive: true });
  for (const entry of vfs.readdirSync("/")) {
    if (`/${entry}` !== PROJECT_DIR) {
      vfs.renameSync(`/${entry}`, `${PROJECT_DIR}/${entry}`);
    }
  }
};

const isExcluded = (path: string, excludes: string[]): boolean =>
  path.split("/").some((segment) => excludes.includes(segment));

const portFromArgs = (args: string[], fallback: number): number => {
  const flag = args.findIndex((arg) => arg === "--port" || arg === "-p");
  const value = flag === -1 ? NaN : Number(args[flag + 1]);
  return Number.isInteger(value) ? value : fallback;
};

const readJson = (path: string): Record<string, unknown> | undefined => {
  if (!vfs.existsSync(path)) return undefined;
  return JSON.parse(vfs.readFileSync(path, "utf8")) as Record<string, unknown>;
};

/** The project lists the package, so it expects the real tool from npm */
const dependsOn = (name: string): boolean => {
  const pkg = readJson(toVfs("/package.json"));
  const deps = {
    ...(pkg?.dependencies ?? {}),
    ...(pkg?.devDependencies ?? {}),
  };
  return name in deps;
};

/** `vite` becomes `node node_modules/vite/bin/vite.js`, as npm's .bin links do */
const resolveBin = (command: string): string | undefined => {
  const modules = toVfs("/node_modules");
  for (const name of vfs.readdirSync(modules)) {
    const scoped = name.startsWith("@")
      ? vfs.readdirSync(`${modules}/${name}`).map((sub) => `${name}/${sub}`)
      : [name];
    for (const pkgName of scoped) {
      const bin = readJson(`${modules}/${pkgName}/package.json`)?.bin;
      const target =
        typeof bin === "string"
          ? pkgName.split("/").pop() === command && bin
          : (bin as Record<string, string> | undefined)?.[command];
      if (target) return `${modules}/${pkgName}/${target.replace(/^\.\//, "")}`;
    }
  }
  return undefined;
};

const startDevServer = (
  command: string,
  args: string[],
): DevServer | undefined => {
  if (
    command === "vite" &&
    (args.length === 0 || args[0] === "dev") &&
    !dependsOn("vite")
  ) {
    return new ViteDevServer(vfs, { port: portFromArgs(args, 5173) });
  }

  if (command === "next" && args[0] === "dev") {
    return new NextDevServer(vfs, { port: portFromArgs(args, 3000) });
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
    // CDN, so they start without an install step. A project that lists vite
    // in package.json gets the real Vite from npm instead.
    send({
      type: "shell.progress",
      shellId,
      progress: { state: "starting_command" },
    });
    (server as ViteDevServer).setHMRTarget(hmrTarget);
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
  moveProjectOutOfRoot();

  send({
    type: "shell.progress",
    shellId,
    progress: { state: "downloading_manifest" },
  });
  const install = await container.run("npm install", {
    cwd: projectRoot,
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
  const bin = resolveBin(command);
  void container
    .run((bin ? ["node", bin, ...args] : [command, ...args]).join(" "), {
      cwd: projectRoot,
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

const handlers: {
  [M in HostMethod]: (
    params: HostMethods[M]["params"],
  ) => HostMethods[M]["result"] | Promise<HostMethods[M]["result"]>;
} = {
  "fs.init": ({ files }) => {
    for (const [path, content] of Object.entries(files)) {
      writeFile(path, content);
    }
  },
  "fs.readFile": ({ path }) => vfs.readFileSync(toVfs(path), "utf8"),
  "fs.writeFile": ({ path, content }) => writeFile(path, content),
  "fs.stat": ({ path }) => {
    const stats = vfs.statSync(toVfs(path));
    return { type: stats.isDirectory() ? "dir" : "file" };
  },
  "fs.rm": ({ path, recursive, force }) => {
    if (!vfs.existsSync(toVfs(path))) {
      if (force) return;
      throw new Error(`ENOENT: no such file or directory, rm '${path}'`);
    }
    removePath(toVfs(path), Boolean(recursive));
  },
  "fs.watch": ({ watchId, excludes }) => {
    const forward = (type: "change" | "remove", vfsPath: string) => {
      const path = fromVfs(vfsPath);
      if (path === undefined || isExcluded(path, excludes)) return;
      send({ type: "fs.watch", watchId, event: { type, path } });
    };
    vfs.on("change", (path) => forward("change", path));
    vfs.on("delete", (path) => forward("remove", path));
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
