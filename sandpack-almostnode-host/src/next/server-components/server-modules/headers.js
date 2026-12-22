import { getRequest } from "sandpack-next/request";

const parseCookies = () => {
  const cookies = new Map();
  for (const pair of (getRequest().headers.cookie ?? "").split(";")) {
    const index = pair.indexOf("=");
    if (index === -1) continue;
    const name = pair.slice(0, index).trim();
    const value = decodeURIComponent(pair.slice(index + 1).trim());
    cookies.set(name, { name, value });
  }
  return cookies;
};

const readOnly = () => {
  throw new Error(
    "Cookies can only be modified in a Server Action or Route Handler",
  );
};

export const headers = async () => new Headers(getRequest().headers);

export const cookies = async () => {
  const all = parseCookies();
  return {
    get: (name) => all.get(name),
    getAll: (name) =>
      [...all.values()].filter((cookie) => !name || cookie.name === name),
    has: (name) => all.has(name),
    get size() {
      return all.size;
    },
    [Symbol.iterator]: () => all.entries(),
    set: readOnly,
    delete: readOnly,
  };
};

export const draftMode = async () => ({
  isEnabled: false,
  enable: () => {},
  disable: () => {},
});
