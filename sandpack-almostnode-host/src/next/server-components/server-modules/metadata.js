import { Fragment, createElement as h } from "react";

const resolveTitle = (title, template) => {
  if (title == null) return undefined;
  if (typeof title === "string") {
    return template ? template.replace("%s", title) : title;
  }
  if (title.absolute) return title.absolute;
  return title.default;
};

export const resolveMetadata = async (modules, props) => {
  let resolved = {};
  let template;
  for (const module of modules) {
    const parent = Promise.resolve(resolved);
    const own = module.generateMetadata
      ? await module.generateMetadata(props, parent)
      : module.metadata;
    if (!own) continue;
    const title = resolveTitle(own.title, template);
    resolved = { ...resolved, ...own, title: title ?? resolved.title };
    template = own.title?.template ?? template;
  }
  return resolved;
};

const list = (value) =>
  value == null ? [] : Array.isArray(value) ? value : [value];

const directives = (value) =>
  typeof value === "string"
    ? value
    : Object.entries(value)
        .filter(([, on]) => typeof on !== "object")
        .map(([name, on]) =>
          on === true ? name : on === false ? `no${name}` : `${name}:${on}`,
        )
        .join(", ");

export const metadataElements = (metadata) => {
  const tags = [
    h("meta", { charSet: "utf-8" }),
    h("meta", {
      name: "viewport",
      content: "width=device-width, initial-scale=1",
    }),
  ];
  const toUrl = (value) => {
    const url = value?.url ?? value;
    return metadata.metadataBase
      ? new URL(url, metadata.metadataBase).href
      : String(url);
  };
  const meta = (attribute, name, content) => {
    if (content != null) {
      tags.push(h("meta", { [attribute]: name, content: String(content) }));
    }
  };

  if (metadata.title) tags.push(h("title", null, metadata.title));
  meta("name", "description", metadata.description);
  if (metadata.keywords) {
    meta("name", "keywords", list(metadata.keywords).join(", "));
  }
  for (const author of list(metadata.authors)) {
    meta("name", "author", author.name);
  }
  if (metadata.robots) meta("name", "robots", directives(metadata.robots));
  if (metadata.alternates?.canonical) {
    tags.push(
      h("link", {
        rel: "canonical",
        href: toUrl(metadata.alternates.canonical),
      }),
    );
  }

  const social = [
    ["property", "og", metadata.openGraph],
    ["name", "twitter", metadata.twitter],
  ];
  for (const [attribute, prefix, values] of social) {
    if (!values) continue;
    const title = resolveTitle(values.title ?? metadata.title);
    meta(attribute, `${prefix}:title`, title);
    meta(
      attribute,
      `${prefix}:description`,
      values.description ?? metadata.description,
    );
    for (const name of ["type", "locale", "card", "site", "creator"]) {
      meta(attribute, `${prefix}:${name}`, values[name]);
    }
    meta(attribute, `${prefix}:site_name`, values.siteName);
    if (values.url) meta(attribute, `${prefix}:url`, toUrl(values.url));
    for (const image of list(values.images)) {
      meta(attribute, `${prefix}:image`, toUrl(image));
    }
  }

  return h(Fragment, null, ...tags);
};
