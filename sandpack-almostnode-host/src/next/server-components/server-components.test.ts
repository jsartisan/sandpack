import { VirtualFS } from "almostnode";
import { describe, expect, it } from "vitest";

import { isClientModule } from "./bundle";
import { resolvePackage } from "./files";
import { fullRange } from "./packages";
import { createRoute } from "./route";

const project = (files: Record<string, string>) => {
  const vfs = new VirtualFS();
  for (const [path, content] of Object.entries(files)) {
    vfs.mkdirSync(path.slice(0, path.lastIndexOf("/")) || "/", {
      recursive: true,
    });
    vfs.writeFileSync(path, content);
  }
  return vfs;
};

describe("isClientModule", () => {
  it.each([
    ['"use client";', true],
    ["// note\n/* a * b */\n'use strict';\n'use client'", true],
    ['import "x";\n"use client";', false],
    ['// "use client"\nexport {}', false],
  ])("%j is %s", (source, expected) => {
    expect(isClientModule(source)).toBe(expected);
  });

  it("stays fast on a long banner", () => {
    const start = performance.now();
    isClientModule(`${"/".repeat(5000)}\n${"/* a */\n".repeat(500)}export {}`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("fullRange", () => {
  it.each([
    ["^19", "^19.0.0"],
    ["^3.1", "^3.1.0"],
    ["^3.x", "^3.0.0"],
    ["~2", "^2.0.0"],
    ["~2.1", "~2.1.0"],
    ["^16 || ^17.0.1", "^16.0.0 || ^17.0.1"],
    [">=1.2.3 <2", ">=1.2.3 <2.0.0"],
    ["1.x", "1.x"],
    ["latest", "latest"],
  ])("writes %s as %s", (range, expected) => {
    expect(fullRange(range)).toBe(expected);
  });
});

it("uses a package's react-server export", () => {
  const vfs = project({
    "/node_modules/a/package.json": JSON.stringify({
      name: "a",
      exports: { ".": { "react-server": "./server.js", default: "./b.js" } },
    }),
    "/node_modules/a/server.js": "",
    "/node_modules/a/b.js": "",
  });
  expect(resolvePackage(vfs, "/app", "a", "import-statement", "/x")).toBe(
    "/node_modules/a/server.js",
  );
});

it("finds a page's layouts through route groups, outermost first", () => {
  const vfs = project({
    "/app/(site)/layout.tsx": "",
    "/app/(site)/blog/layout.tsx": "",
    "/app/(site)/blog/page.tsx": "",
  });
  const { segments } = createRoute(
    vfs,
    "/app",
    "/app/(site)/blog/page.tsx",
    {},
  );
  expect(segments.map(({ layout }) => layout)).toEqual([
    undefined,
    "/app/(site)/layout.tsx",
    "/app/(site)/blog/layout.tsx",
  ]);
});
