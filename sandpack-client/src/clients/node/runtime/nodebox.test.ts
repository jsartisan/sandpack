import { createNodeboxRuntime } from "./nodebox";

const { mockGetByShellId, mockWatch } = vi.hoisted(() => ({
  mockGetByShellId: vi.fn(),
  mockWatch: vi.fn(),
}));

vi.mock("@codesandbox/nodebox", () => ({
  INJECT_MESSAGE_TYPE: "INJECT_AND_INVOKE",
  PREVIEW_LOADED_MESSAGE_TYPE: "PREVIEW_LOADED",
  Nodebox: vi.fn(function () {
    return {
      connect: vi.fn(),
      fs: { watch: mockWatch },
      shell: { create: vi.fn() },
      preview: { getByShellId: mockGetByShellId },
    };
  }),
}));

const createRuntime = () =>
  createNodeboxRuntime({ iframe: {} as HTMLIFrameElement });

describe(createNodeboxRuntime, () => {
  it("resolves the preview URL from the process id", async () => {
    mockGetByShellId.mockResolvedValue({
      url: "https://preview.test",
      sourceShellId: "shell-1",
      port: 3000,
    });

    await expect(
      createRuntime().preview.getUrlByProcessId("shell-1"),
    ).resolves.toBe("https://preview.test");
    expect(mockGetByShellId).toHaveBeenCalledWith("shell-1");
  });

  it("recognizes the preview loaded message", () => {
    const runtime = createRuntime();

    expect(runtime.isPreviewLoadedMessage({ type: "PREVIEW_LOADED" })).toBe(
      true,
    );
    expect(runtime.isPreviewLoadedMessage({ type: "urlchange" })).toBe(false);
    expect(runtime.isPreviewLoadedMessage(null)).toBe(false);
    expect(runtime.isPreviewLoadedMessage("PREVIEW_LOADED")).toBe(false);
  });

  it("posts inject messages to the preview iframe", () => {
    const postMessage = vi.fn();
    const iframe = { contentWindow: { postMessage } } as never;

    createRuntime().injectScript(iframe, {
      uid: "historyListener",
      code: "exports.activate = () => {}",
      scope: { channelId: "abc" },
    });

    expect(postMessage).toHaveBeenCalledWith(
      {
        uid: "historyListener",
        type: "INJECT_AND_INVOKE",
        code: "exports.activate = () => {}",
        scope: { channelId: "abc" },
      },
      "*",
    );
  });

  it("forwards file system watch events", async () => {
    const listener = vi.fn();
    mockWatch.mockImplementation((_includes, _excludes, cb) => {
      cb({ type: "change", path: "/index.js" });
      return Promise.resolve({ dispose: vi.fn() });
    });

    await createRuntime().fs.watch(["*"], ["node_modules"], listener);

    expect(mockWatch).toHaveBeenCalledWith(
      ["*"],
      ["node_modules"],
      expect.any(Function),
    );
    expect(listener).toHaveBeenCalledWith({
      type: "change",
      path: "/index.js",
    });
  });
});
