import { Sandpack } from "@codesandbox/sandpack-react";

// Where the sandbox should find the relay. The sandbox runs in the visitor's
// browser, so this must be reachable from the browser (not from Vite's server).
// Set VITE_RELAY="" to skip the relay (Neon databases only).
const RELAY = import.meta.env.VITE_RELAY ?? "localhost:8080/v1";
const RELAY_TOKEN = import.meta.env.VITE_RELAY_TOKEN ?? "";
const DATABASE_URL =
  import.meta.env.VITE_DATABASE_URL ??
  "postgres://postgres:postgres@127.0.0.1:5432/postgres";

const sandboxCode = `import { Client, neonConfig } from "@neondatabase/serverless";
import { RELAY, RELAY_TOKEN, DATABASE_URL } from "./config.js";

// Browsers have no TCP sockets, so the driver speaks the Postgres protocol
// over a WebSocket. The relay turns that WebSocket into a TCP connection.
// With RELAY empty, the driver uses the database host's own WebSocket
// endpoint instead, which only Neon databases have.
if (RELAY) {
  neonConfig.wsProxy = (host, port) =>
    RELAY + "?address=" + host + ":" + port +
    (RELAY_TOKEN ? "&token=" + encodeURIComponent(RELAY_TOKEN) : "");
  // ws:// for a relay on this machine, wss:// for anything else.
  neonConfig.useSecureWebSocket = !/^(localhost|127\\.0\\.0\\.1)[:/]/.test(RELAY);
  neonConfig.pipelineConnect = false; // plain Postgres uses SCRAM, not cleartext
}

const out = document.getElementById("app");
const show = (html) => (out.innerHTML = html);

async function main() {
  show("Connecting through " + (RELAY || "the database's own WebSocket endpoint") + " ...");
  const client = new Client(DATABASE_URL);
  await client.connect();

  const { rows } = await client.query(
    "select id, title, done from todos order by id"
  );
  const { rows: [{ version }] } = await client.query("select version()");
  await client.end();

  show(
    "<h3>Rows from Postgres</h3>" +
    "<ul id='rows'>" +
    rows.map((r) => "<li>" + (r.done ? "✅ " : "⬜ ") + r.title + "</li>").join("") +
    "</ul><p id='version'><small>" + version + "</small></p>"
  );
}

main().catch((err) => {
  console.error(err);
  // A refused WebSocket (bad token, target not allowlisted, relay down)
  // surfaces as a bare error event with no message.
  const message = err && err.message
    ? err.message
    : !RELAY
    ? "Could not open a WebSocket to the database host."
    : "Could not open the WebSocket to the relay at " + RELAY +
      ". Is it running, and does it accept this token and target?";
  show("<pre id='error' style='color:crimson'>" + message + "</pre>");
});
`;

export function App() {
  return (
    <main style={{ padding: 24 }}>
      <h1 style={{ fontSize: 20 }}>Postgres from a Sandpack sandbox</h1>
      <p style={{ maxWidth: 720 }}>
        The code on the left runs in the sandbox iframe and queries a real
        Postgres with <code>@neondatabase/serverless</code>.{" "}
        {RELAY ? (
          <>
            Its traffic goes over a WebSocket to the relay at{" "}
            <code>{RELAY}</code>, which forwards the bytes to Postgres over
            TCP.
          </>
        ) : (
          <>
            No relay is set, so it uses the Neon database's own WebSocket
            endpoint.
          </>
        )}
      </p>
      <Sandpack
        template="vanilla"
        options={{ editorHeight: 520, showConsole: true, showConsoleButton: true }}
        customSetup={{
          dependencies: { "@neondatabase/serverless": "1.2.2" },
        }}
        files={{
          "/index.js": sandboxCode,
          "/config.js": {
            code:
              `export const RELAY = ${JSON.stringify(RELAY)};\n` +
              `export const RELAY_TOKEN = ${JSON.stringify(RELAY_TOKEN)};\n` +
              `export const DATABASE_URL = ${JSON.stringify(DATABASE_URL)};\n`,
            hidden: true,
          },
        }}
      />
    </main>
  );
}
