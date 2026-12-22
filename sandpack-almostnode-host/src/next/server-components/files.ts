import type { VirtualFS } from "almostnode";
import {
  exports as matchExports,
  imports as matchImports,
} from "resolve.exports";

const EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".json"];

const CODE_FILE = /\.[cm]?[jt]sx?$/;

export const isCodeFile = (path: string): boolean => CODE_FILE.test(path);

export const dirname = (path: string): string =>
  path.slice(0, path.lastIndexOf("/")) || "/";

const normalize = (path: string): string => {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return "/" + parts.join("/");
};

const isFile = (vfs: VirtualFS, path: string): boolean =>
  vfs.existsSync(path) && !vfs.statSync(path).isDirectory();

export const resolveFile = (
  vfs: VirtualFS,
  from: string,
  specifier: string,
): string | undefined => {
  const path = normalize(
    specifier.startsWith("/") ? specifier : `${from}/${specifier}`,
  );
  const candidates = [
    path,
    ...EXTENSIONS.map((extension) => path + extension),
    // TypeScript lets `./file.js` point at `file.ts`
    ...(/\.jsx?$/.test(path)
      ? [path.replace(/\.js(x?)$/, ".ts$1"), path.replace(/\.js$/, ".tsx")]
      : []),
    ...EXTENSIONS.map((extension) => `${path}/index${extension}`),
  ];
  return candidates.find((candidate) => isFile(vfs, candidate));
};

export const splitSpecifier = (
  specifier: string,
): { name: string; subpath: string } => {
  const parts = specifier.split("/");
  const name = parts.splice(0, specifier.startsWith("@") ? 2 : 1).join("/");
  return { name, subpath: parts.join("/") };
};

export const readPackage = (vfs: VirtualFS, directory: string) => {
  const path = `${directory}/package.json`;
  return isFile(vfs, path)
    ? JSON.parse(vfs.readFileSync(path, "utf8"))
    : undefined;
};

export const findPackage = (vfs: VirtualFS, from: string) => {
  for (let directory = from; ; directory = dirname(directory)) {
    const manifest = readPackage(vfs, directory);
    if (manifest) return { directory, manifest };
    if (directory === "/") return undefined;
  }
};

const conditionsFor = (kind: string) => ({
  conditions: ["react-server", "node"],
  require: kind === "require-call" || kind === "require-resolve",
  unsafe: false,
});

export const resolvePackage = (
  vfs: VirtualFS,
  from: string,
  specifier: string,
  kind: string,
  extraRoot: string,
): string | undefined => {
  const { name, subpath } = splitSpecifier(specifier);
  const roots = [];
  for (let directory = from; ; directory = dirname(directory)) {
    roots.push(directory === "/" ? "" : directory);
    if (directory === "/") break;
  }
  roots.push(extraRoot);

  for (const root of roots) {
    const directory = `${root}/node_modules/${name}`;
    const manifest = readPackage(vfs, directory);
    if (!manifest) continue;

    if (manifest.exports) {
      const [target] =
        matchExports(manifest, specifier, conditionsFor(kind)) ?? [];
      return target && resolveFile(vfs, directory, target);
    }
    return resolveFile(
      vfs,
      directory,
      subpath ? `./${subpath}` : `./${manifest.main ?? "index.js"}`,
    );
  }
  return undefined;
};

export const resolveSubpathImport = (
  vfs: VirtualFS,
  from: string,
  specifier: string,
  kind: string,
): { directory: string; target: string } | undefined => {
  const found = findPackage(vfs, from);
  if (!found?.manifest.imports) return undefined;
  const [target] =
    matchImports(found.manifest, specifier, conditionsFor(kind)) ?? [];
  return target ? { directory: found.directory, target } : undefined;
};
