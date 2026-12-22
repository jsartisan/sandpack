import { createAlmostnodeRuntime } from "@codesandbox/sandpack-client";
import React from "react";

import type { SandpackFiles } from "./types";

import { Sandpack } from "./";

export default {
  title: "Runtimes/almostnode",
};

/**
 * The host page must run on its own origin. Start it with
 * `pnpm --filter sandpack-almostnode-host dev`, or point
 * STORYBOOK_ALMOSTNODE_HOST_URL at a deployed copy.
 */
const HOST_URL =
  (import.meta as unknown as { env: Record<string, string | undefined> }).env
    .STORYBOOK_ALMOSTNODE_HOST_URL ?? "http://localhost:4174/";

const nextAppRouter: SandpackFiles = {
  "/app/layout.jsx": `export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}`,
  "/app/page.jsx": `import Link from "next/link";

export default function Page() {
  return (
    <main>
      <h1>Hello from the app router</h1>
      <Link href="/about">About</Link>
    </main>
  );
}`,
  "/app/about/page.jsx": `export default function About() {
  return <h1>About</h1>;
}`,
  "/package.json": JSON.stringify(
    {
      scripts: { dev: "next dev" },
      dependencies: {
        next: "^16.0.0",
        react: "^19.0.0",
        "react-dom": "^19.0.0",
      },
    },
    null,
    2,
  ),
};

const viteReact: SandpackFiles = {
  "/index.html": `<!DOCTYPE html>
<html lang="en">
  <head>
    <title>Vite on almostnode</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>`,
  "/src/main.jsx": `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);`,
  "/src/App.jsx": `import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <button onClick={() => setCount(count + 1)}>
      Clicked {count} times
    </button>
  );
}`,
  "/package.json": JSON.stringify(
    {
      scripts: { dev: "vite" },
      dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
      devDependencies: { vite: "^7.0.0", "@vitejs/plugin-react": "^5.0.0" },
    },
    null,
    2,
  ),
};

const options = {
  bundlerURL: HOST_URL,
  experimental_nodeRuntime: createAlmostnodeRuntime,
  showConsoleButton: true,
};

export const NextAppRouter = () => (
  <Sandpack
    customSetup={{ environment: "node" }}
    files={nextAppRouter}
    options={{ ...options, activeFile: "/app/page.jsx" }}
  />
);

export const ViteReact = () => (
  <Sandpack
    customSetup={{ environment: "node" }}
    files={viteReact}
    options={{ ...options, activeFile: "/src/App.jsx" }}
  />
);
