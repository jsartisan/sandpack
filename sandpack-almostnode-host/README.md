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

- A project that lists `vite` in its `package.json` gets the real Vite from
  npm, with its `vite.config` plugins. React through `@vitejs/plugin-react`
  and Svelte 5 through `@sveltejs/vite-plugin-svelte` work, with HMR.
- `vite` without that dependency, and `next dev`, start almostnode's built-in
  dev servers. They are lookalikes built on esbuild, not the real tools. They
  skip `npm install`, load packages from esm.sh, and ignore `vite.config`
  plugins. Next.js supports the pages and app routers.
- Any other start command runs `npm install`, then runs the command in
  almostnode. A server it starts with `http.createServer().listen()` becomes
  the preview, and WebSocket connections from the preview reach its `upgrade`
  handler. Before the first such command, the project moves from `/` to
  `/project`, because tools such as Vite misbehave at the filesystem root.

almostnode 0.2.14 needs fixes for real Node tools to run. They live in
`patches/almostnode@0.2.14.patch` at the repository root, which pnpm applies
on install.
