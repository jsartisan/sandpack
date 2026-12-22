# sandpack-almostnode-host

A static page that runs Sandpack's `node` environment on
[almostnode](https://github.com/macaly/almostnode), an open-source Node.js
emulator, in place of Nodebox.

Sandpack loads this page in its hidden runtime iframe. Previews load from
`/__virtual__/<port>/` on the same origin, through almostnode's service worker.

## Use it

1. Build the page with `pnpm --filter sandpack-almostnode-host build`.
2. Deploy `dist/` on an origin of its own, not the origin of the app that
   embeds Sandpack. The service worker must be served at `/__sw__.js`.
3. Point Sandpack at it:

```tsx
import { createAlmostnodeRuntime } from "@jsartisan/sandpack-client";

<Sandpack
  customSetup={{ environment: "node" }}
  files={files}
  options={{
    bundlerURL: "https://your-almostnode-host.example/",
    experimental_nodeRuntime: createAlmostnodeRuntime,
  }}
/>;
```

The project's copy runs at https://runtime.sandpack.pawan.dev, a subdomain of
the `sandpack.pawan.dev` static website on Hostinger (`.hostinger/site.json`),
served from `public_html/runtime`. `public/.htaccess` keeps the service worker
uncached there.

For local work, `pnpm --filter sandpack-almostnode-host dev` serves it on
port 4174, which the Storybook stories under "Runtimes/almostnode" use.

## What runs

- `vite` and `next dev` start almostnode's built-in dev servers. They are
  lookalikes built on esbuild, not the real tools. They skip `npm install`
  and load packages from esm.sh. Vite serves files under `/src` with HMR. It
  ignores `vite.config` plugins, so Svelte and Vue projects do not work yet.
- `next dev` supports the pages and app routers. `src/next/` adds what
  almostnode's server lacks. See [Next.js](#nextjs).
- Any other start command runs `npm install`, then runs the command in
  almostnode. A server it starts with `http.createServer().listen()` becomes
  the preview.

## Next.js

- Pages can live in `app/` or `src/app/`, and in `pages/` or `src/pages/`.
- React loads in the version that the project's `package.json` asks for, from
  18 up. Projects on React 17 or older run on 18.2.
- Tailwind 4 runs through its browser build, which can't load plugins or
  config files. The preview skips `@plugin` and `@config` rules and says so in
  the console.
- Packages that aren't on npm work when their built files are part of the
  sandbox, under `/node_modules/<name>/`. Supply their dependencies the same
  way, or bundle them in. Never send a registry token to the
  sandbox, because everyone who opens the preview can read it.
- Route handlers can use `tsconfig.json` path aliases, npm packages,
  `node:fs` and `next/og`. `next/headers` and `request.cookies` do not work.
- A page's CSS loads with the page. CSS that only another route imports is
  missing after a client-side navigation, until a reload.
- `sitemap.ts`, `robots.ts` and `manifest.ts` work. `generateSitemaps` does not.

Pages and layouts still render in the browser, not on a server. A page that
imports `node:fs` or `node:child_process` fails to load, and route handlers
can't start child processes.
