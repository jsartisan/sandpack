import { PackageManager, type VirtualFS } from "almostnode";

import {
  findPackage,
  readPackage,
  resolvePackage,
  splitSpecifier,
} from "./files";

/**
 * Packages for server components live apart from the project's own
 * node_modules, because almostnode serves anything in there to the browser
 * instead of loading it from the CDN.
 */
export const PACKAGES_ROOT = "/.next/server-packages";

const SERVER_RENDERER = "react-server-dom-webpack";

/** Server components need React 19, whatever the project asks for */
const reactRange = (requested: string | undefined): string => {
  const major = Number(requested?.match(/\d+/)?.[0]);
  return major >= 19 ? requested! : "^19.0.0";
};

/** almostnode only matches ranges like `^1.0.0`, not `^1` or `~1.2` */
export const fullRange = (range: string): string =>
  range
    .replace(/~(\d+)(?=$|[\s|]|\.[xX*])/g, "^$1")
    .replace(
      /([\^~<>=]\s*)(\d+)(?:\.(\d+|[xX*]))?(?:\.[xX*])?(?=$|[\s|])/g,
      (_match, operator, major, minor) =>
        `${operator}${major}.${/^\d/.test(minor) ? minor : 0}.0`,
    );

type PackageManagerOptions = NonNullable<
  ConstructorParameters<typeof PackageManager>[1]
>;
type PackageManifest =
  NonNullable<PackageManagerOptions["cache"]> extends Map<
    string,
    infer Manifest
  >
    ? Manifest
    : never;

const REACT_PACKAGES = ["react", "react-dom"];

/**
 * Keeps almostnode from installing peer dependencies, which would replace
 * React 19 with the version a package asks for. A peer that server code
 * imports installs when it's imported.
 */
class PackageManifests extends Map<string, PackageManifest> {
  override set(name: string, manifest: PackageManifest): this {
    for (const version of Object.values(manifest.versions)) {
      delete version.peerDependencies;
      version.dependencies = Object.fromEntries(
        Object.entries(version.dependencies ?? {})
          .filter(([dependency]) => !REACT_PACKAGES.includes(dependency))
          .map(([dependency, range]) => [dependency, fullRange(range)]),
      );
    }
    return super.set(name, manifest);
  }
}

export class ServerPackages {
  private vfs: VirtualFS;
  private manager: PackageManager;
  private queue: Promise<unknown> = Promise.resolve();
  private installs = new Map<string, Promise<void>>();
  private react?: Promise<string>;

  constructor(vfs: VirtualFS) {
    this.vfs = vfs;
    this.manager = new PackageManager(vfs, {
      cwd: PACKAGES_ROOT,
      cache: new PackageManifests(),
    });
  }

  private dependencies(from = "/"): Record<string, string> {
    const project = readPackage(this.vfs, "");
    const importer = findPackage(this.vfs, from)?.manifest;
    return {
      ...importer?.peerDependencies,
      ...project?.devDependencies,
      ...project?.dependencies,
      ...importer?.dependencies,
    };
  }

  private install(name: string, range: string): Promise<void> {
    const spec = `${name}@${fullRange(range)}`;
    let install = this.installs.get(spec);
    if (!install) {
      install = this.queue.then(async () => {
        await this.manager.install(spec, { transform: false });
      });
      this.queue = install.catch(() => this.installs.delete(spec));
      this.installs.set(spec, install);
    }
    return install;
  }

  installReact(): Promise<string> {
    this.react ??= (async () => {
      const { react } = this.dependencies();
      const range = reactRange(react);
      await this.install("react", range);
      const modules = `${PACKAGES_ROOT}/node_modules`;
      const { version } = JSON.parse(
        this.vfs.readFileSync(`${modules}/react/package.json`, "utf8"),
      );
      await this.install("react-dom", version);

      // The renderer must match React's version exactly. It is one file here
      // because installing the package would also install webpack.
      const response = await fetch(
        `https://unpkg.com/${SERVER_RENDERER}@${version}/cjs/${SERVER_RENDERER}-server.browser.development.js`,
      );
      if (!response.ok) {
        throw new Error(
          `Could not load ${SERVER_RENDERER}@${version} (${response.status})`,
        );
      }
      const directory = `${modules}/${SERVER_RENDERER}`;
      this.vfs.mkdirSync(directory, { recursive: true });
      this.vfs.writeFileSync(
        `${directory}/server.browser.js`,
        await response.text(),
      );
      this.vfs.writeFileSync(
        `${directory}/package.json`,
        JSON.stringify({ name: SERVER_RENDERER, version }),
      );
      return version;
    })().catch((error) => {
      this.react = undefined;
      throw error;
    });
    return this.react;
  }

  async resolve(
    from: string,
    specifier: string,
    kind: string,
  ): Promise<string> {
    const { name } = splitSpecifier(specifier);
    const isReact = ["react", "react-dom", SERVER_RENDERER].includes(name);
    // A second copy of React would not share state with the renderer
    const find = () =>
      resolvePackage(
        this.vfs,
        isReact ? PACKAGES_ROOT : from,
        specifier,
        kind,
        PACKAGES_ROOT,
      );

    const found = find();
    if (found) return found;

    const range = this.dependencies(from)[name];
    if (range && !isReact) {
      await this.install(name, range);
      const installed = find();
      if (installed) return installed;
    }
    throw new Error(
      range
        ? `Can't resolve '${specifier}' in ${name}@${range}`
        : `Can't resolve '${specifier}'. Is it in package.json?`,
    );
  }
}
