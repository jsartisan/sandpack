// @vitest-environment jsdom
import { ALMOSTNODE_CHANNEL } from "./protocol";
import type { HostEvent, HostRequestMessage } from "./protocol";

import { createAlmostnodeRuntime } from ".";

const HOST = "https://host.test";

/** Stands in for the host page inside the runtime iframe */
const createFakeHost = (
  handle: (request: HostRequestMessage) => unknown,
  { announceReady = true } = {},
) => {
  const fromHost = (data: unknown) =>
    window.dispatchEvent(new MessageEvent("message", { data, origin: HOST }));
  const emit = (event: HostEvent) =>
    fromHost({ channel: ALMOSTNODE_CHANNEL, kind: "event", event });

  const iframe = {
    setAttribute: () => {
      if (announceReady) queueMicrotask(() => emit({ type: "ready" }));
    },
    contentWindow: {
      postMessage: (request: HostRequestMessage) =>
        queueMicrotask(() => {
          try {
            const result = handle(request);
            fromHost({
              channel: ALMOSTNODE_CHANNEL,
              kind: "response",
              id: request.id,
              ok: true,
              result,
            });
          } catch (error) {
            fromHost({
              channel: ALMOSTNODE_CHANNEL,
              kind: "response",
              id: request.id,
              ok: false,
              error: (error as Error).message,
            });
          }
        }),
    },
  } as unknown as HTMLIFrameElement;

  return { iframe, emit };
};

describe(createAlmostnodeRuntime, () => {
  it("requires the host page URL", () => {
    expect(() =>
      createAlmostnodeRuntime({ iframe: {} as HTMLIFrameElement }),
    ).toThrow(/bundlerURL/);
  });

  it("reads files through the host page", async () => {
    const { iframe } = createFakeHost((request) =>
      request.method === "fs.readFile"
        ? `contents of ${request.params.path}`
        : undefined,
    );
    const runtime = createAlmostnodeRuntime({ iframe, runtimeUrl: `${HOST}/` });

    await runtime.connect();

    await expect(runtime.fs.readFile("/index.js", "utf8")).resolves.toBe(
      "contents of /index.js",
    );
  });

  it("rejects with the host page's error", async () => {
    const { iframe } = createFakeHost(() => {
      throw new Error("ENOENT");
    });
    const runtime = createAlmostnodeRuntime({ iframe, runtimeUrl: `${HOST}/` });

    await runtime.connect();

    await expect(runtime.fs.stat("/missing")).rejects.toThrow("ENOENT");
  });

  it("delivers a shell's output and exit only to that shell", async () => {
    const { iframe, emit } = createFakeHost(() => undefined);
    const runtime = createAlmostnodeRuntime({ iframe, runtimeUrl: `${HOST}/` });
    await runtime.connect();

    const shell = runtime.shell.create();
    const other = runtime.shell.create();
    const output: string[] = [];
    const exits: number[] = [];
    shell.stdout.on("data", (data) => output.push(data));
    other.stdout.on("data", (data) => output.push(`other: ${data}`));
    await shell.on("exit", (code) => exits.push(code));

    const { id } = await shell.runCommand("node", ["server.js"]);
    expect(shell.state).toBe("running");

    emit({ type: "shell.stdout", shellId: id, data: "listening" });
    emit({ type: "shell.exit", shellId: id, exitCode: 1 });

    expect(output).toEqual(["listening"]);
    expect(exits).toEqual([1]);
    expect(shell.state).toBe("idle");
  });

  it("ignores messages from other origins", async () => {
    const { iframe } = createFakeHost(() => undefined, {
      announceReady: false,
    });
    const runtime = createAlmostnodeRuntime({ iframe, runtimeUrl: `${HOST}/` });
    const connected = vi.fn();
    void runtime.connect().then(connected);

    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          channel: ALMOSTNODE_CHANNEL,
          kind: "event",
          event: { type: "ready" },
        },
        origin: "https://evil.test",
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(connected).not.toHaveBeenCalled();
  });
});
