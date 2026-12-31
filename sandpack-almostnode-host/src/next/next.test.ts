import { VirtualFS } from "almostnode";
import { describe, expect, it } from "vitest";

import { findMetadataRoute, serializeMetadata } from "./metadata";
import { injectStyles } from "./styles";
import { withRequestedReact } from "./versions";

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

const withDependencies = (dependencies: Record<string, string>) =>
  project({ "/package.json": JSON.stringify({ dependencies }) });

describe("withRequestedReact", () => {
  const urls = [
    "https://esm.sh/react@18.2.0?dev",
    "https://esm.sh/react@18.2.0&dev/jsx-runtime",
    "https://esm.sh/react-dom@18.2.0?dev",
    "https://esm.sh/react-dom@18.2.0/client?dev",
  ].join("\n");

  it("loads the project's version, with one copy of React", () => {
    const vfs = withDependencies({ react: "^19.0.0", "react-dom": "19.1.0" });
    expect(withRequestedReact(urls, vfs).split("\n")).toEqual([
      "https://esm.sh/react@^19.0.0?dev",
      "https://esm.sh/react@^19.0.0&dev/jsx-runtime",
      "https://esm.sh/react-dom@19.1.0?dev&external=react",
      "https://esm.sh/react-dom@19.1.0/client?dev&external=react",
    ]);
  });

  it("uses latest for a range a URL can't hold", () => {
    const vfs = withDependencies({ react: ">=18 <20", "react-dom": "*" });
    expect(withRequestedReact(urls, vfs)).toContain("react@latest?dev");
  });

  it("keeps 18.2.0 for React 17, which has no react-dom/client", () => {
    const vfs = withDependencies({ react: "^17.0.2", "react-dom": "^17.0.2" });
    expect(withRequestedReact(urls, vfs)).toBe(urls);
  });

  it("changes nothing without a readable package.json", () => {
    const vfs = project({ "/package.json": "{ half typed" });
    expect(withRequestedReact(urls, vfs)).toBe(urls);
  });
});

describe("injectStyles", () => {
  const html =
    '<script src="https://cdn.tailwindcss.com"></script><link rel="stylesheet" href="/__virtual__/3000/app/globals.css">';

  it("loads Tailwind 4 and skips what its browser build can't run", () => {
    const result = injectStyles(
      html,
      '@import "tailwindcss";\n@plugin "@tailwindcss/typography";\n.a{}',
      withDependencies({ tailwindcss: "^4.1.0" }),
    );
    expect(result).toContain("@tailwindcss/browser@^4.1.0");
    expect(result).not.toContain("cdn.tailwindcss.com");
    expect(result).toContain(
      `textContent: ${JSON.stringify('@import "tailwindcss";\n\n.a{}')}`,
    );
    expect(result).not.toContain("<link");
  });

  it.each(["^3.4.0", "3.x", ">=3"])(
    "keeps Tailwind 3 for %s",
    (tailwindcss) => {
      expect(injectStyles(html, "", withDependencies({ tailwindcss }))).toBe(
        html,
      );
    },
  );

  it("drops the Tailwind 3 config script for Tailwind 4", () => {
    expect(
      injectStyles(
        `${html}<script>\n  tailwind.config = {};\n</script>`,
        '@import "tailwindcss";',
        project({}),
      ),
    ).not.toContain("tailwind.config");
  });
});

describe("metadata routes", () => {
  it("finds a file in a route group", () => {
    const vfs = project({ "/src/app/(site)/robots.ts": "" });
    expect(findMetadataRoute(vfs, "/src/app", "/robots.txt")?.file).toBe(
      "/src/app/(site)/robots.ts",
    );
    expect(findMetadataRoute(vfs, "/src/app", "/sitemap.xml")).toBeUndefined();
  });

  it("escapes sitemap URLs", () => {
    expect(
      serializeMetadata("sitemap", [{ url: "https://a.example/?a=1&b=2" }]),
    ).toContain("<loc>https://a.example/?a=1&amp;b=2</loc>");
  });

  it("writes every robots rule", () => {
    expect(
      serializeMetadata("robots", {
        rules: [{ userAgent: ["A", "B"], allow: "/", disallow: "/api/" }],
        sitemap: "https://a.example/sitemap.xml",
      }),
    ).toBe(
      "User-Agent: A\nUser-Agent: B\nAllow: /\nDisallow: /api/\n\nSitemap: https://a.example/sitemap.xml\n",
    );
  });
});
