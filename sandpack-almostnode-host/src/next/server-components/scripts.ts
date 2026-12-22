import { Runtime, stream, type VirtualFS } from "almostnode";

import { bundleScript, type BundleContext, type ServerBundle } from "./bundle";

const SCRIPT_PENDING = "SANDPACK_SCRIPT_PENDING";

interface RunOptions {
  cwd?: string;
  env?: Record<string, string>;
  encoding?: string;
}

/**
 * Runs `execFileSync("node", [script])` for server components.
 *
 * Bundling a script is asynchronous, but the call has to return at once. So
 * the first call throws and records the script, `prepare` bundles it, and the
 * page renders again. The script itself must finish synchronously.
 */
export class NodeScripts {
  private vfs: VirtualFS;
  private bundles = new Map<string, ServerBundle | Error>();
  private pending = new Set<string>();

  constructor(vfs: VirtualFS) {
    this.vfs = vfs;
  }

  get hasPending(): boolean {
    return this.pending.size > 0;
  }

  async prepare(context: BundleContext): Promise<void> {
    for (const path of this.pending) {
      this.bundles.set(
        path,
        await bundleScript(context, path).catch((error: Error) => error),
      );
    }
    this.pending.clear();
  }

  fileChanged(path: string): void {
    for (const [script, bundle] of this.bundles) {
      if (bundle instanceof Error || bundle.files.has(path)) {
        this.bundles.delete(script);
      }
    }
  }

  run = (
    path: string,
    args: string[],
    options: RunOptions = {},
  ): string | Uint8Array => {
    const bundle = this.bundles.get(path);
    if (!bundle) {
      this.pending.add(path);
      throw Object.assign(new Error(`${path} is not bundled yet`), {
        digest: SCRIPT_PENDING,
      });
    }
    if (bundle instanceof Error) throw bundle;

    let stdout = "";
    let stderr = "";
    const runtime = new Runtime(this.vfs, {
      cwd: options.cwd,
      env: options.env,
      onStdout: (data) => (stdout += data),
      onStderr: (data) => (stderr += data),
      onConsole: (method, values) => {
        const line = values.map(String).join(" ") + "\n";
        if (method === "error" || method === "warn") stderr += line;
        else stdout += line;
      },
    });

    let status: number | undefined;
    const child = runtime.getProcess();
    child.argv = ["node", path, ...args];
    child.exit = (code = 0) => {
      status = code;
      throw new Error(`process.exit(${code})`);
    };

    // Running a file makes its process the global one
    const parent = globalThis.process;
    try {
      runtime.execute(bundle.code, "/.next/server/script.cjs");
    } catch (error) {
      if (status !== 0) {
        throw Object.assign(
          new Error(`Command failed: node ${path}\n${stderr || String(error)}`),
          { status: status ?? 1, stdout, stderr },
        );
      }
    } finally {
      globalThis.process = parent;
    }

    return options.encoding && options.encoding !== "buffer"
      ? stdout
      : stream.Buffer.from(stdout);
  };
}
