import type { VirtualFS } from "almostnode";

type Kind = "sitemap" | "robots" | "manifest";

const METADATA_FILES: Record<string, { kind: Kind; type: string }> = {
  "sitemap.xml": { kind: "sitemap", type: "application/xml" },
  "robots.txt": { kind: "robots", type: "text/plain" },
  "manifest.webmanifest": {
    kind: "manifest",
    type: "application/manifest+json",
  },
};

export interface MetadataRoute {
  /** The project file that generates the response, such as /app/sitemap.ts */
  file: string;
  kind: Kind;
  type: string;
}

/** Finds the file behind a URL such as /sitemap.xml, inside route groups too */
export const findMetadataRoute = (
  vfs: VirtualFS,
  appDir: string,
  pathname: string,
): MetadataRoute | undefined => {
  const segments = pathname.split("/").filter(Boolean);
  const metadata = METADATA_FILES[segments.pop() ?? ""];
  if (!metadata) return undefined;

  const search = (directory: string, rest: string[]): string | undefined => {
    if (!vfs.existsSync(directory)) return undefined;
    const names = vfs.readdirSync(directory) as string[];
    const [next, ...remaining] = rest;
    const name = names.find((candidate) =>
      next === undefined
        ? /^(ts|js|tsx|jsx)$/.test(candidate.replace(`${metadata.kind}.`, ""))
        : candidate === next,
    );
    const found =
      name === undefined || next === undefined
        ? name && `${directory}/${name}`
        : search(`${directory}/${name}`, remaining);
    if (found) return found;

    for (const group of names.filter((candidate) =>
      /^\(.+\)$/.test(candidate),
    )) {
      const inGroup = search(`${directory}/${group}`, rest);
      if (inGroup) return inGroup;
    }
    return undefined;
  };

  const file = search(appDir, segments);
  return file ? { file, ...metadata } : undefined;
};

const list = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const escapeXml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

interface SitemapEntry {
  url: string;
  lastModified?: string | Date;
  changeFrequency?: string;
  priority?: number;
  alternates?: { languages?: Record<string, string> };
  images?: string[];
}

const sitemapXml = (entries: SitemapEntry[]): string => {
  const element = (name: string, value: unknown) =>
    value === undefined
      ? []
      : [`<${name}>${escapeXml(String(value))}</${name}>`];

  const urls = entries.map((entry) =>
    [
      "<url>",
      ...element("loc", entry.url),
      ...Object.entries(entry.alternates?.languages ?? {}).map(
        ([language, href]) =>
          `<xhtml:link rel="alternate" hreflang="${escapeXml(language)}" href="${escapeXml(href)}" />`,
      ),
      ...list(entry.images).map(
        (image) =>
          `<image:image><image:loc>${escapeXml(image)}</image:loc></image:image>`,
      ),
      ...element(
        "lastmod",
        entry.lastModified instanceof Date
          ? entry.lastModified.toISOString()
          : entry.lastModified,
      ),
      ...element("changefreq", entry.changeFrequency),
      ...element("priority", entry.priority),
      "</url>",
    ].join("\n"),
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
};

interface RobotsRule {
  userAgent?: string | string[];
  allow?: string | string[];
  disallow?: string | string[];
  crawlDelay?: number;
}

interface Robots {
  rules: RobotsRule | RobotsRule[];
  sitemap?: string | string[];
  host?: string;
}

const robotsTxt = ({ rules, sitemap, host }: Robots): string => {
  const groups = list(rules).map((rule) =>
    [
      ...list(rule.userAgent ?? "*").map((agent) => `User-Agent: ${agent}`),
      ...list(rule.allow).map((path) => `Allow: ${path}`),
      ...list(rule.disallow).map((path) => `Disallow: ${path}`),
      ...list(rule.crawlDelay).map((delay) => `Crawl-delay: ${delay}`),
      "",
    ].join("\n"),
  );
  return [
    ...groups,
    ...list(host).map((name) => `Host: ${name}`),
    ...list(sitemap).map((url) => `Sitemap: ${url}`),
    "",
  ].join("\n");
};

/** Turns what a metadata file's default export returns into what it serves */
export const serializeMetadata = (kind: Kind, value: unknown): string => {
  switch (kind) {
    case "sitemap":
      return sitemapXml(value as SitemapEntry[]);
    case "robots":
      return robotsTxt(value as Robots);
    case "manifest":
      return JSON.stringify(value);
  }
};
