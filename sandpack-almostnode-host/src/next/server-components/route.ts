import type { VirtualFS } from "almostnode";

import { dirname } from "./files";

const CONVENTIONS = [
  "layout",
  "template",
  "error",
  "loading",
  "not-found",
] as const;

export type Convention = (typeof CONVENTIONS)[number];

export type Segment = Partial<Record<Convention, string>>;

export interface Route {
  segments: Segment[];
  page?: string;
  params: Record<string, string | string[]>;
}

const findConvention = (
  vfs: VirtualFS,
  directory: string,
  name: string,
): string | undefined =>
  [".tsx", ".jsx", ".ts", ".js"]
    .map((extension) => `${directory}/${name}${extension}`)
    .find((path) => vfs.existsSync(path));

export const createRoute = (
  vfs: VirtualFS,
  appDir: string,
  page: string | undefined,
  params: Route["params"],
): Route => {
  const directories = [appDir];
  if (page) {
    for (const part of dirname(page).slice(appDir.length).split("/")) {
      if (part) directories.push(`${directories.at(-1)}/${part}`);
    }
  }

  const segments = directories.map((directory) =>
    Object.fromEntries(
      CONVENTIONS.map((name) => [
        name,
        findConvention(vfs, directory, name),
      ]).filter(([, path]) => path),
    ),
  );
  return { segments, page, params };
};
