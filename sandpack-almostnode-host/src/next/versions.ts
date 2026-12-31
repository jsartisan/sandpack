import type { VirtualFS } from "almostnode";

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const EXACT_OR_RANGE = /^[\^~]?\d+(\.\d+){0,2}(-[\w.]+)?$/;
const DIST_TAG = /^[a-z]+$/;

/**
 * The version of a package the project asks for, in a form a CDN URL takes.
 * Forms a CDN can't take, such as `>=18 <20` or `workspace:*`, become `latest`.
 */
export const requestedVersion = (
  vfs: VirtualFS,
  name: string,
  manifestPath = "/package.json",
): string | undefined => {
  if (!vfs.existsSync(manifestPath)) return undefined;

  let manifest: PackageJson;
  try {
    manifest = JSON.parse(vfs.readFileSync(manifestPath, "utf8"));
  } catch {
    // The editor can hold a half-typed package.json
    return undefined;
  }

  const version =
    manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];
  if (version === undefined) return undefined;
  return EXACT_OR_RANGE.test(version) || DIST_TAG.test(version)
    ? version
    : "latest";
};

const PINNED_REACT =
  /https:\/\/esm\.sh\/(react|react-dom)@18\.2\.0(?:&dev\/|(\/[\w-]+)?\?dev)/g;

/** The lowest major version a requested version allows, if it names one */
export const majorVersion = (version: string): number | undefined => {
  const [major] = /\d+/.exec(version) ?? [];
  return major === undefined ? undefined : Number(major);
};

/**
 * almostnode writes React 18.2.0 URLs into every page and module it serves.
 * This points them at the project's version. react-dom loads `react` through
 * the page's import map, so that the page has one copy of React. Projects on
 * React 17 or older stay on 18.2.0, because almostnode renders with
 * `react-dom/client`.
 */
export const withRequestedReact = (code: string, vfs: VirtualFS): string =>
  code.replace(PINNED_REACT, (url, name: string, subpath = "") => {
    const version = requestedVersion(vfs, name);
    if (version === undefined || (majorVersion(version) ?? 18) < 18) return url;

    const base = `https://esm.sh/${name}@${version}`;
    const external = name === "react-dom" ? "&external=react" : "";
    return url.endsWith("&dev/")
      ? `${base}&dev${external}/`
      : `${base}${subpath}?dev${external}`;
  });
